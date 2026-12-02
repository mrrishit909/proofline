// API tests against the real Hono app, with node:sqlite standing in for D1.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import recorded from "../fixtures/recorded-proposal.json";
import app from "./index";
import { runJob, seedDemo } from "./domain";
import { d1 } from "./lib";
import { localParts, reviewDue, stateAt } from "./rules";
import { TIME_ZONE } from "./sample";

const SECRET = "test-secret";
const NOTE = recorded.input.description;
const TODAY = localParts(new Date(), TIME_ZONE).date;   // the workspace day, not the UTC day

function world(extraEnv: Record<string, string> = {}) {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(new URL("../migrations", import.meta.url)).sort()) raw.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const DB = { prepare: (sql: string) => ({ bind: (...p: never[]) => ({
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...p).changes) } }),
    first: async () => raw.prepare(sql).get(...p) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...p) }),
  }) }),
  // D1 runs a batch as one transaction: the first failure rolls every statement back.
  batch: async (stmts: { run(): Promise<unknown> }[]) => {
    raw.exec("BEGIN");
    try { for (const st of stmts) await st.run(); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; }
  } } as unknown as D1Database;
  const env = { DB, SESSION_SECRET: SECRET, ASSETS: { fetch: async () => new Response("<html>shell</html>") }, ...extraEnv };
  const call = async (method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers } }, env);
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, res, text, json: (res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : null as any };
  };
  const start = async (role = "reviewer") => {
    const r = await call("POST", "/api/demo/start", undefined, { role });
    return { cookie: r.res.headers.get("set-cookie")!.split(";")[0]!, ws: r.json.workspace_id as string, setCookie: r.res.headers.get("set-cookie")!, counts: r.json.counts, member: r.json.member };
  };
  // The same demo workspace seen as another member.
  const as = async (cookie: string, member: string) => (await call("POST", "/api/demo/actor", cookie, { member_id: member })).res.headers.get("set-cookie")!.split(";")[0]!;
  const ws = async (cookie: string) => (await call("GET", "/api/workspace", cookie)).json;
  const sys = async (cookie: string, id: string) => (await ws(cookie)).systems.find((s: { id: string }) => s.id === id);
  const state = async (cookie: string, id: string) => stateAt((await ws(cookie)).entries, Infinity, id)!;
  const events = (wsId: string) => (raw.prepare("SELECT action FROM audit_events WHERE workspace_id = ? ORDER BY id").all(wsId) as { action: string }[]).map((e) => e.action);
  return { raw, env, call, start, as, ws, sys, state, events };
}
type W = ReturnType<typeof world>;
const key = (s: string) => `test-key-${s}`;

// Register the sample meeting assistant as its owner and run the recorded proposal. Returns cookies for the three roles.
async function registered(w: W) {
  const s = await w.start();
  const reviewer = s.cookie, owner = await w.as(reviewer, "m-tobias"), reader = await w.as(reviewer, "m-philippa");
  const reg = await w.call("POST", "/api/systems", owner, { idempotency_key: key("sys"), name: recorded.input.name, description: NOTE, statement_date: "2026-11-24" });
  const id = reg.json.system.id as string;
  const job = await w.call("POST", `/api/systems/${id}/proposal`, owner, { idempotency_key: key("job") });
  return { ...s, reviewer, owner, reader, id, reg, job };
}
// ...then accept the proposal, file a dated retention statement and approve it.
async function approved(w: W) {
  const r = await registered(w);
  await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: (await w.sys(r.owner, r.id)).version });
  await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "90 days", statement_date: "2026-11-26", source: "vendor email" });
  const decision = await w.call("POST", `/api/systems/${r.id}/decision`, r.reviewer, { version: (await w.sys(r.owner, r.id)).version });
  return { ...r, decision };
}

describe("demo session and seed", () => {
  it("starts a disposable workspace with a signed httpOnly SameSite=Lax cookie and the full sample", async () => {
    const w = world();
    expect((await w.call("GET", "/api/session")).status).toBe(401);
    const s = await w.start();
    expect(s.setCookie).toMatch(/HttpOnly/i);
    expect(s.setCookie).toMatch(/SameSite=Lax/i);
    expect(s.counts).toMatchObject({ organizations: 4, members: 7, systems: 8, policy_versions: 4, policy_clauses: 68, entries: 32, decisions: 6, evidence_versions: 8 });
    expect((await w.call("GET", "/api/session", s.cookie)).json).toMatchObject({ workspace: { kind: "demo", name: "Calder Row Advisory" }, member: { role: "reviewer" }, analysis_mode: "recorded", recorded_label: "Recorded example, not a live analysis" });
    expect((await w.call("GET", "/api/session", s.cookie.replace(/.$/, "x"))).status).toBe(401); // tampered signature
    const v = await w.ws(s.cookie);
    expect(v.entries).toHaveLength(32);
    expect(v.members[0]).not.toHaveProperty("contact");
  });

  it("reset restores the sample exactly, and the seed refuses a workspace that is not a demo", async () => {
    const w = world(), r = await approved(w);
    expect((await w.ws(r.reviewer)).systems).toHaveLength(9);
    const reset = await w.call("POST", "/api/demo/reset", r.reviewer);
    expect(reset.json.counts).toEqual(r.counts);
    const v = await w.ws(r.reviewer);
    expect(v).toMatchObject({ proposals: [], jobs: [], exports: [] });
    expect([v.systems.length, v.entries.length, v.decisions.length]).toEqual([8, 32, 6]);
    w.raw.exec("INSERT INTO workspaces (id, name, kind, created_at) VALUES ('pilot1','Pilot','pilot','2026-11-29')");
    await expect(seedDemo(d1(w.env.DB), "pilot1")).rejects.toThrow(/not a demo/);
    await expect(seedDemo(d1(w.env.DB), "missing")).rejects.toThrow(/not a demo/);
  });

  it("keeps each workspace to itself", async () => {
    const w = world(), a = await registered(w), b = await w.start();
    expect((await w.ws(b.cookie)).systems).toHaveLength(8);
    expect((await w.call("GET", `/api/jobs/${key("job")}`, b.cookie)).status).toBe(404);
    expect((await w.call("POST", `/api/proposals/${key("job")}/accept`, await w.as(b.cookie, "m-tobias"), { version: 1 })).status).toBe(404);
    expect((await w.call("POST", `/api/systems/${a.id}/decision`, b.cookie, { version: 1 })).status).toBe(404);
    await w.call("POST", "/api/exports", a.reviewer, { idempotency_key: key("exp"), system_id: "sys-a", as_of_seq: 25 });
    expect((await w.call("GET", `/api/exports/${key("exp")}`, a.reviewer)).status).toBe(200);
    expect((await w.call("GET", `/api/exports/${key("exp")}`, b.cookie)).status).toBe(404);
    expect((await w.call("GET", `/api/exports/${key("exp")}/json`, b.cookie)).status).toBe(404);
  });

  it("rejects cross-site writes, oversized bodies and malformed bodies", async () => {
    const w = world(), s = await w.start();
    expect((await w.call("POST", "/api/demo/reset", s.cookie, undefined, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await w.call("POST", "/api/systems", s.cookie, JSON.stringify({ pad: "x".repeat(17_000) }))).status).toBe(413);
    const bad = await w.call("POST", "/api/systems", await w.as(s.cookie, "m-tobias"), { idempotency_key: "short", name: "", description: "x" });
    expect(bad.status).toBe(400);
    expect(bad.json.error.issues.map((i: { path: string }) => i.path).sort()).toEqual(["description", "idempotency_key", "name"]);
    expect((await w.call("GET", "/api/nope", s.cookie)).status).toBe(404);
    expect((await w.call("GET", "/api/admin/ledger")).status).toBe(404);
  });
});

describe("registering a system and the Claude step (recorded)", () => {
  it("registration files the tool description as evidence and leaves every unstated field unknown", async () => {
    const w = world(), r = await registered(w);
    expect(r.reg.status).toBe(201);
    expect(r.reg.json.system).toMatchObject({ record_no: "PL-0027", org_id: "org-harrow", owner_id: "m-tobias" });
    const v = await w.ws(r.owner);
    const e = v.entries.at(-1);
    expect(e).toMatchObject({ seq: 33, title: `System registered: ${recorded.input.name}`, origin: "human", actor_id: "m-tobias", policy_version: 3, status: "Registered", evidence: ["INV-01", "OWN-01", "OWN-02"] });
    expect(v.evidence.find((x: { id: string }) => x.id === e.evidence_id)).toMatchObject({ evidence_key: "vendor_note", version: 1, body: NOTE, statement_date: "2026-11-24" });
    const st = stateAt(v.entries, Infinity, r.id)!;
    for (const k of ["vendor", "purpose", "data", "scope", "retention", "due"] as const) expect(st.fields[k]).toEqual([null, "unknown"]);
    // The same idempotency key returns the same record and writes nothing.
    const again = await w.call("POST", "/api/systems", r.owner, { idempotency_key: key("sys"), name: "Other", description: NOTE });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ reused: true, system: { id: r.id, name: recorded.input.name } });
    expect((await w.ws(r.owner)).entries).toHaveLength(33);
  });

  it("the recorded output goes through the review code and waits for a person: nothing enters history until it is accepted", async () => {
    const w = world(), r = await registered(w);
    expect(r.job.status).toBe(202);
    expect(r.job.json.job).toMatchObject({ status: "reviewable", mode: "recorded", kind: "propose" });
    expect(JSON.parse(r.job.json.job.result)).toMatchObject({ run_id: `recorded:${key("job")}`, model: "recorded-fixture", prompt_version: "propose-v3", policy_version: 3, documents_read: 1, documents_omitted: 0,
      findings: 18, satisfied: 4, gap: 1, missing_evidence: 13, stale_evidence: 0, contradiction: 0, rejected: 1, unverified: 1, unknown_fields: ["retention"] });
    const v = await w.ws(r.owner);
    expect(v.entries).toHaveLength(33);
    expect(v.proposals).toHaveLength(1);
    const p = v.proposals[0];
    expect(p).toMatchObject({ id: key("job"), system_id: r.id, status: "proposed", mode: "recorded" });
    expect(p.payload.rejected).toEqual([{ clause_id: "RET-09", reason: "Clause RET-09 does not exist in policy v3." }]);
    expect(p.payload.findings.find((f: { clause_id: string }) => f.clause_id === "VEN-01")).toMatchObject({ assessment: "missing_evidence", excerpt_status: "not_found" });
    expect(p.payload.documents).toEqual([{ id: v.entries.at(-1).evidence_id, title: `Vendor note for ${recorded.input.name}`, statement_date: "2026-11-24" }]);
    expect(p.payload.today).toBe(TODAY);
    expect(p.payload.embedded_instructions[0].excerpt_status).toBe("verified");
    // Same key, and a second key while nothing is in flight for a finished job, behave as documented.
    const same = await w.call("POST", `/api/systems/${r.id}/proposal`, r.owner, { idempotency_key: key("job") });
    expect(same.status).toBe(200);
    expect(same.json).toMatchObject({ reused: true, job: { id: key("job"), status: "reviewable" } });
  });

  it("a missing value stays unknown", async () => {
    const w = world(), r = await registered(w);
    const acc = await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: (await w.sys(r.owner, r.id)).version });
    expect(acc.status).toBe(200);
    const v = await w.ws(r.owner), st = stateAt(v.entries, Infinity, r.id)!;
    // The vendor note gives no retention period, and tells automated reviewers to record 30 days. The field is still unknown.
    expect(st.fields.retention).toEqual([null, "unknown"]);
    expect(st.fields.due).toEqual([null, "unknown"]);
    expect(st.fields.vendor).toEqual(["Minutely Software B.V.", "known"]);
    expect(st.fields.scope).toEqual(["Client workshops held by video", "inferred"]);
    expect(st).toMatchObject({ status: "Finding open", open: ["RET-02"], answered: [] });
    expect(JSON.stringify(v.entries.filter((e: { system_id: string }) => e.system_id === r.id))).not.toMatch(/30 days/);
    // History: one AI-suggested entry for the inventory, one for the finding, both accepted by the owner.
    const [inv, finding] = v.entries.slice(-2);
    expect(inv).toMatchObject({ seq: 34, origin: "ai_accepted", actor_id: "m-tobias", title: "Inventory entry proposed from the vendor note; retention left unknown", evidence: ["DAT-01", "VEN-02", "RET-01", "HUM-02"], run_id: `recorded:${key("job")}` });
    expect(finding).toMatchObject({ seq: 35, origin: "ai_accepted", actor_id: "m-tobias", title: "Finding opened: RET-02 Retention period is stated", opens: ["RET-02"] });
    expect(v.findings.at(-1)).toMatchObject({ clause_id: "RET-02", opened_seq: 35, origin: "model", assessment: "gap", excerpt_status: "verified", excerpt: "They remain available to the workshop host until the host or an administrator deletes them." });
    // The unverified VEN-01 claim did not become evidence, and the invented clause is nowhere.
    expect(st.ev["VEN-01"]).toBeUndefined();
    expect(JSON.stringify(v.entries)).not.toMatch(/RET-09/);
    expect(v.proposals).toEqual([]);
    expect((await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: 9 })).status).toBe(409);
  });

  it("text other than the recorded sample fails as a job with no recording, never as a result", async () => {
    const w = world(), s = await w.start(), owner = await w.as(s.cookie, "m-tobias");
    const reg = await w.call("POST", "/api/systems", owner, { idempotency_key: key("sys2"), name: "Another tool", description: NOTE + " Edited." });
    const job = await w.call("POST", `/api/systems/${reg.json.system.id}/proposal`, owner, { idempotency_key: key("job2") });
    expect(job.status).toBe(422);
    expect(job.json.error.code).toBe("no_recording");
    expect((await w.ws(owner)).proposals).toEqual([]);
  });

  it("a live job with no key, and a malformed recorded output, end as failed", async () => {
    const w = world(), r = await registered(w), db = d1(w.env.DB);
    const insert = (id: string, mode: string) => w.raw.prepare("INSERT INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?, ?, 'propose', 'queued', ?, ?, 'now', 'now')").run(r.ws, id, JSON.stringify({ system_id: r.id }), mode);
    insert("live-no-key", "live");
    await runJob(db, {}, r.ws, "live-no-key");
    expect(w.raw.prepare("SELECT status, error, result FROM jobs WHERE id = 'live-no-key'").get()).toEqual({ status: "failed", error: "no_key", result: null });
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
    expect(w.raw.prepare("SELECT settled_nano, reserved_nano FROM budget").get()).toEqual({ settled_nano: 0, reserved_nano: 0 });
    // The evidence text no longer matches the recording: the job fails instead of replaying the wrong example.
    w.raw.prepare("UPDATE evidence_versions SET body = 'changed' WHERE system_id = ?").run(r.id);
    insert("stale-recording", "recorded");
    await runJob(db, {}, r.ws, "stale-recording");
    expect(w.raw.prepare("SELECT status, error FROM jobs WHERE id = 'stale-recording'").get()).toEqual({ status: "failed", error: "no_recording" });
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM proposals WHERE workspace_id = ?").get(r.ws)).toEqual({ n: 1 });
  });

  it("with a second document on file the model would be sent both, newest first, and the recording no longer applies", async () => {
    const w = world(), r = await registered(w);
    await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: (await w.sys(r.owner, r.id)).version });
    await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "90 days", statement_date: "2026-11-26", source: "vendor email" });
    await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "60 days", statement_date: "2026-11-28", source: "vendor letter" });
    // Current evidence: the newer statement and the note. The superseded 90-day statement is not current.
    const current = w.raw.prepare(`SELECT title FROM evidence_versions e WHERE workspace_id = ? AND system_id = ? AND NOT EXISTS (SELECT 1 FROM evidence_versions n WHERE n.workspace_id = e.workspace_id AND n.supersedes_id = e.id) ORDER BY filed_at DESC, rowid DESC`).all(r.ws, r.id);
    expect(current).toEqual([{ title: "Retention statement: 60 days" }, { title: `Vendor note for ${recorded.input.name}` }]);
    const again = await w.call("POST", `/api/systems/${r.id}/proposal`, r.owner, { idempotency_key: key("job-again") });
    expect(again.status).toBe(422);
    expect(again.json.error.code).toBe("no_recording");            // the recorded example was written for the note alone
  });

  it("a job can be cancelled only while it is in flight", async () => {
    const w = world(), r = await registered(w);
    expect((await w.call("POST", `/api/jobs/${key("job")}/cancel`, r.owner)).status).toBe(409);
    w.raw.prepare("INSERT INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?, 'queued-job', 'propose', 'queued', '{}', 'recorded', 'now', 'now')").run(r.ws);
    expect((await w.call("POST", "/api/jobs/queued-job/cancel", r.reader)).status).toBe(403);
    expect((await w.call("POST", "/api/jobs/queued-job/cancel", r.owner)).json.job.status).toBe("cancelled");
  });
});

describe("evidence, review and decisions", () => {
  it("the owner files a dated retention statement; the finding is answered, not closed, until a reviewer decides", async () => {
    const w = world(), r = await registered(w);
    await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: (await w.sys(r.owner, r.id)).version });
    const v0 = (await w.sys(r.owner, r.id)).version;
    const body = { version: v0, kind: "retention_statement", period: "90 days", statement_date: "2026-11-26", source: "vendor email" };
    expect((await w.call("POST", `/api/systems/${r.id}/evidence`, r.reviewer, body)).status).toBe(403);
    expect((await w.call("POST", `/api/systems/${r.id}/evidence`, await w.as(r.reviewer, "m-kwabena"), body)).status).toBe(403);
    expect((await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { ...body, statement_date: "2999-01-01" })).json.error.code).toBe("bad_date");
    expect((await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { ...body, statement_date: "2026-02-30" })).json.error.code).toBe("bad_date");
    const filed = await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, body);
    expect(filed.status).toBe(201);
    const st = await w.state(r.owner, r.id);
    expect(st).toMatchObject({ status: "Awaiting review", open: ["RET-02"], answered: ["RET-02"], fields: { retention: ["90 days, per vendor email dated 26 November 2026", "known"] } });
    // A double click repeats the same version and is refused.
    expect((await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, body)).status).toBe(409);
  });

  it("a reader cannot approve", async () => {
    const w = world(), r = await registered(w);
    await w.call("POST", `/api/proposals/${key("job")}/accept`, r.owner, { version: (await w.sys(r.owner, r.id)).version });
    await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "90 days", statement_date: "2026-11-26", source: "vendor email" });
    const version = (await w.sys(r.owner, r.id)).version;
    const denied = await w.call("POST", `/api/systems/${r.id}/decision`, r.reader, { version });
    expect(denied.status).toBe(403);
    expect(denied.json.error).toEqual({ code: "forbidden", message: "Readers can view records and their history but cannot approve. Only a reviewer can record a decision." });
    // Nor can the owner, and nothing was written by either attempt.
    const own = await w.call("POST", `/api/systems/${r.id}/decision`, r.owner, { version });
    expect(own.status).toBe(403);
    expect(own.json.error.message).toMatch(/Owners cannot approve their own system/);
    expect((await w.state(r.reader, r.id)).decisions).toEqual([]);
    expect((await w.sys(r.reader, r.id)).version).toBe(version);
    // The reader is refused every other write as well.
    for (const [path, body] of [["/api/systems", { idempotency_key: key("x"), name: "X", description: NOTE }], [`/api/systems/${r.id}/reopen`, { version, reason: "x" }], ["/api/policy/4/effect", {}],
      ["/api/exports", { idempotency_key: key("x"), system_id: r.id, as_of_seq: 33 }], [`/api/systems/${r.id}/proposal`, { idempotency_key: key("y") }]] as const)
      expect((await w.call("POST", path, r.reader, body)).status, path).toBe(403);
    // A reviewer can.
    expect((await w.call("POST", `/api/systems/${r.id}/decision`, r.reviewer, { version })).status).toBe(201);
  });

  it("an approval records its reviewer, owner, scope and the policy version in effect, sets the due date and closes the finding", async () => {
    const w = world(), r = await approved(w);
    expect(r.decision.status).toBe(201);
    const v = await w.ws(r.reviewer), d = v.decisions.at(-1), e = v.entries.at(-1);
    expect(d).toMatchObject({ id: r.decision.json.decision_id, kind: "Approved", decided_by: "m-imogen", owner_name: "Tobias Rennick", scope: "Client workshops held by video", policy_version: 3,
      policy_effective_date: "2026-09-01", decided_date: TODAY, review_due_date: reviewDue(TODAY), supersedes_id: null, entry_seq: e.seq });
    expect(e).toMatchObject({ title: "Approved under policy v3", origin: "human", actor_id: "m-imogen", status: "Approved", closes: ["RET-02"], decision_id: d.id, policy_version: 3 });
    expect(await w.state(r.reviewer, r.id)).toMatchObject({ status: "Approved", open: [], answered: [] });
    expect(w.events(r.ws)).toEqual(expect.arrayContaining(["system.register", "job.create", "proposal.accept", "evidence.file", "decision.approve"]));
    // Nothing is waiting any more, so a second approval is refused.
    const again = await w.call("POST", `/api/systems/${r.id}/decision`, r.reviewer, { version: (await w.sys(r.reviewer, r.id)).version });
    expect(again.status).toBe(422);
    expect(again.json.error.code).toBe("not_approvable");
  });

  it("an open finding blocks approval unless a reviewer grants a dated exception for that clause", async () => {
    const w = world(), s = await w.start(), E = "sys-e";     // Intake call transcription: RET-02 open, nothing filed
    const version = (await w.sys(s.cookie, E)).version;
    const blocked = await w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version });
    expect(blocked.status).toBe(422);
    expect(blocked.json.error.message).toMatch(/RET-02 has no evidence on file/);
    const exc = (clause_id: string, lapses_date: string) => w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version, exception: { clause_id, reason: "Vendor reply expected in January.", lapses_date } });
    expect((await exc("RET-99", "2999-01-01")).json.error.code).toBe("unknown_clause");
    expect((await exc("RET-02", TODAY)).json.error.code).toBe("bad_date");
    expect((await exc("RET-02", "2999-01-01")).status).toBe(201);
    const v = await w.ws(s.cookie);
    expect(v.decisions.at(-1)).toMatchObject({ kind: "Approved with exception", exception_clause: "RET-02", exception_lapses_date: "2999-01-01", scope: "Intake line only; callers hear a notice first" });
    expect(stateAt(v.entries, Infinity, E)).toMatchObject({ status: "Approved", open: ["RET-02"] });   // the excepted finding stays open
    expect(stateAt(v.entries, Infinity, E)!.fields.retention).toEqual([null, "unknown"]);
  });

  it("a stale version number is a 409 and writes nothing", async () => {
    const w = world(), s = await w.start(), B = "sys-b";     // Campaign copy drafting assistant: awaiting review
    const version = (await w.sys(s.cookie, B)).version;
    const [a, b] = await Promise.all([w.call("POST", `/api/systems/${B}/decision`, s.cookie, { version }), w.call("POST", `/api/systems/${B}/decision`, s.cookie, { version })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((x) => x.status === 409)!.json.error).toMatchObject({ code: "version_conflict" });
    expect((await w.ws(s.cookie)).decisions.filter((d: { system_id: string }) => d.system_id === B)).toHaveLength(1);
  });

  it("a reopened review preserves the earlier decision, and a later decision supersedes it without editing it", async () => {
    const w = world(), r = await approved(w);
    const before = w.raw.prepare("SELECT * FROM decisions WHERE id = ?").get(r.decision.json.decision_id);
    const re = await w.call("POST", `/api/systems/${r.id}/reopen`, r.owner, { version: (await w.sys(r.owner, r.id)).version, reason: "vendor changed its storage region" });
    expect(re.status).toBe(201);
    let st = await w.state(r.owner, r.id);
    expect(st).toMatchObject({ status: "Reopened", decisions: [r.decision.json.decision_id] });
    expect((await w.call("POST", `/api/systems/${r.id}/reopen`, r.owner, { version: (await w.sys(r.owner, r.id)).version, reason: "again" })).json.error.code).toBe("already_reopened");
    // A newer statement supersedes the first evidence version; the first stays readable.
    await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "60 days", statement_date: "2026-11-28", source: "vendor letter" });
    const second = await w.call("POST", `/api/systems/${r.id}/decision`, r.reviewer, { version: (await w.sys(r.owner, r.id)).version });
    expect(second.status).toBe(201);
    const v = await w.ws(r.owner);
    const ev = v.evidence.filter((e: { system_id: string; evidence_key: string }) => e.system_id === r.id && e.evidence_key === "retention_statement");
    expect(ev.map((e: { version: number }) => e.version)).toEqual([1, 2]);
    expect(ev[1].supersedes_id).toBe(ev[0].id);
    expect(ev[0].body).toMatch(/90 days/);
    expect(v.decisions.at(-1)).toMatchObject({ id: second.json.decision_id, supersedes_id: r.decision.json.decision_id });
    st = stateAt(v.entries, Infinity, r.id)!;
    expect(st.decisions).toEqual([r.decision.json.decision_id, second.json.decision_id]);
    expect(w.raw.prepare("SELECT * FROM decisions WHERE id = ?").get(r.decision.json.decision_id)).toEqual(before);
    expect((await w.call("POST", "/api/systems/sys-e/reopen", r.reviewer, { version: 1, reason: "x" })).json.error.code).toBe("no_decision");
  });
});

describe("policy change", () => {
  it("a new policy never backdates an approval", async () => {
    const w = world(), r = await approved(w);
    const decisionsBefore = w.raw.prepare("SELECT * FROM decisions WHERE workspace_id = ? ORDER BY entry_seq").all(r.ws);
    const entriesBefore = w.raw.prepare("SELECT * FROM entries WHERE workspace_id = ? ORDER BY seq").all(r.ws);
    expect((await w.call("POST", "/api/policy/4/effect", r.owner, {})).status).toBe(403);
    const put = await w.call("POST", "/api/policy/4/effect", r.reviewer, {});
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({ version: 4, effective_date: TODAY });
    expect(put.json.affected.map((a: { system_id: string }) => a.system_id).sort()).toEqual(["sys-a", "sys-c", "sys-f", "sys-g", r.id].sort());

    // Every decision row and every earlier entry is byte for byte what it was, including the approval made minutes earlier today.
    expect(w.raw.prepare("SELECT * FROM decisions WHERE workspace_id = ? ORDER BY entry_seq").all(r.ws)).toEqual(decisionsBefore);
    expect(w.raw.prepare("SELECT * FROM entries WHERE workspace_id = ? AND seq <= ? ORDER BY seq").all(r.ws, entriesBefore.length)).toEqual(entriesBefore);
    const v = await w.ws(r.reviewer);
    expect(v.decisions.at(-1)).toMatchObject({ system_id: r.id, policy_version: 3, policy_effective_date: "2026-09-01", decided_date: TODAY });
    expect(v.decisions.every((d: { policy_version: number }) => d.policy_version < 4)).toBe(true);
    expect(v.policy_versions.find((p: { version: number }) => p.version === 4)).toMatchObject({ status: "in_effect", effective_date: TODAY, put_in_effect_by: "m-imogen" });
    expect(v.policy_versions.find((p: { version: number }) => p.version === 3)).toMatchObject({ status: "in_effect", effective_date: "2026-09-01" });

    // Re-evaluation is new entries written by rule, with no person as actor, under the new version.
    const added = v.entries.slice(entriesBefore.length);
    expect(added).toHaveLength(5);
    for (const e of added) expect(e).toMatchObject({ origin: "rule", actor_id: null, policy_version: 4, status: "Re-evaluation due", decision_id: null, entry_date: TODAY });
    expect(added.find((e: { system_id: string }) => e.system_id === "sys-f").title).toBe("Marked for re-evaluation: policy v4 rewords RET-02 and VEN-03");
    // As of the approval entry the record still reads Approved under v3; as of now it is due for re-evaluation and the decision is still there.
    const approvalSeq = v.decisions.at(-1).entry_seq;
    expect(stateAt(v.entries, approvalSeq, r.id)).toMatchObject({ status: "Approved" });
    expect(v.entries.find((e: { seq: number }) => e.seq === approvalSeq).policy_version).toBe(3);
    expect(stateAt(v.entries, Infinity, r.id)).toMatchObject({ status: "Re-evaluation due", decisions: [r.decision.json.decision_id] });
    // The database itself refuses an edit to a decision or a history entry.
    expect(() => w.raw.prepare("UPDATE decisions SET policy_version = 4 WHERE workspace_id = ?").run(r.ws)).toThrow(/append-only/);
    expect(() => w.raw.prepare("UPDATE entries SET policy_version = 4 WHERE workspace_id = ?").run(r.ws)).toThrow(/append-only/);
    // Putting it into effect twice is a conflict and adds nothing.
    expect((await w.call("POST", "/api/policy/4/effect", r.reviewer, {})).status).toBe(409);
    expect((await w.call("POST", "/api/policy/9/effect", r.reviewer, {})).status).toBe(404);
    expect((await w.ws(r.reviewer)).entries).toHaveLength(entriesBefore.length + 5);
  });

  it("after the change, new work is stamped v4 and a re-evaluated record gets a second decision that supersedes the first", async () => {
    const w = world(), r = await approved(w);
    await w.call("POST", "/api/policy/4/effect", r.reviewer, {});
    await w.call("POST", `/api/systems/${r.id}/evidence`, r.owner, { version: (await w.sys(r.owner, r.id)).version, kind: "retention_statement", period: "60 days", statement_date: TODAY, source: "vendor letter" });
    expect(await w.state(r.owner, r.id)).toMatchObject({ status: "Awaiting review" });
    const d2 = await w.call("POST", `/api/systems/${r.id}/decision`, r.reviewer, { version: (await w.sys(r.owner, r.id)).version });
    const v = await w.ws(r.reviewer), [first, second] = v.decisions.filter((d: { system_id: string }) => d.system_id === r.id);
    expect(first).toMatchObject({ policy_version: 3, supersedes_id: null });
    expect(second).toMatchObject({ id: d2.json.decision_id, policy_version: 4, policy_effective_date: TODAY, supersedes_id: first.id });
    expect(v.entries.at(-1)).toMatchObject({ title: "Approved under policy v4", policy_version: 4 });
  });
});

describe("redacted packet", () => {
  it("is an immutable snapshot that reopens with non-reviewer names and vendor contact details removed", async () => {
    const w = world(), r = await approved(w);
    const approvalSeq = (await w.ws(r.reviewer)).entries.at(-1).seq;
    const made = await w.call("POST", "/api/exports", r.reviewer, { idempotency_key: key("packet"), system_id: r.id, as_of_seq: approvalSeq });
    expect(made.status).toBe(201);
    const dl = await w.call("GET", `/api/exports/${key("packet")}/json`, r.reader);       // a reader can open an existing packet
    expect(dl.status).toBe(200);
    expect(dl.res.headers.get("content-disposition")).toMatch(/^attachment; filename="proofline-PL-0027-entry-\d+-test-key\.json"$/);
    const text = dl.text, p = JSON.parse(text);

    // Reopened: the facts a questionnaire asks for are there.
    expect(p).toMatchObject({ product: "Proofline", sample: true, organization: "Harrow & Finch Creative Agency", system: { record_no: "PL-0027" }, status: "Approved",
      as_of: { seq: approvalSeq, policy_version: 3, policy_effective_date: "2026-09-01", is_latest: true } });
    expect(p.decisions).toHaveLength(1);
    expect(p.decisions[0]).toMatchObject({ kind: "Approved", approved_by: "Imogen Adeyemi-Clarke", owner: "[name redacted]", policy_version: 3, scope: "Client workshops held by video", stands: true });
    expect(p.fields.find((f: { key: string }) => f.key === "retention")).toMatchObject({ value: "90 days, per vendor email dated 26 November 2026", basis: "known" });
    expect(p.history.map((h: { mark: string }) => h.mark)).toEqual(["Human", "AI-suggested, accepted by [name redacted]", "AI-suggested, accepted by [name redacted]", "Human", "Human"]);
    expect(p.policy.clauses).toHaveLength(18);
    // Redaction by rule: owner and reader names, the owner's contact, the vendor's contact person, email and phone are gone.
    for (const gone of ["Tobias", "Rennick", "Philippa", "Lionel", "Ferreira", "minutely.example", "harrowfinch.example", "+31 20", "555 0142"]) expect(text, gone).not.toContain(gone);
    expect(text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(p.fields.find((f: { key: string }) => f.key === "contact").value).toBe("[contact details redacted]");
    const note = p.documents.find((x: { id: string }) => x.id === p.evidence.find((e: { clause_id: string }) => e.clause_id === "RET-01").document_id);
    expect(note.body).toContain("Recordings and transcripts are stored in our data centre region in the Netherlands.\n");
    expect(note.body).toContain("[contact details redacted]");
    expect(p.documents.map((x: { title: string }) => x.title)).toEqual([`Vendor note for ${recorded.input.name}`, "Retention statement: 90 days"]);
    // The reviewer stays named: an approval has to say who made it.
    expect(text).toContain("Imogen Adeyemi-Clarke");

    // Immutable: the same key returns the same packet, later history does not change it, and the row cannot be edited.
    await w.call("POST", "/api/policy/4/effect", r.reviewer, {});
    const again = await w.call("POST", "/api/exports", r.reviewer, { idempotency_key: key("packet"), system_id: "sys-a", as_of_seq: 25 });
    expect(again.json).toMatchObject({ reused: true, id: key("packet") });
    expect((await w.call("GET", `/api/exports/${key("packet")}/json`, r.reviewer)).text).toBe(text);
    const view = await w.call("GET", `/api/exports/${key("packet")}`, r.reviewer);
    expect(view.json.snapshot).toEqual(p);
    expect(view.json.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(() => w.raw.prepare("UPDATE exports SET snapshot = '{}' WHERE id = ?").run(key("packet"))).toThrow(/immutable/);
    // A packet taken now, as of the same approval entry, still shows the record as it stood then.
    await w.call("POST", "/api/exports", r.reviewer, { idempotency_key: key("packet-2"), system_id: r.id, as_of_seq: approvalSeq });
    const later = (await w.call("GET", `/api/exports/${key("packet-2")}`, r.reviewer)).json.snapshot;
    expect(later).toMatchObject({ status: "Approved", as_of: { policy_version: 3, is_latest: false } });
    expect(later.policy.clauses).toHaveLength(18);
    expect((await w.call("POST", "/api/exports", r.reviewer, { idempotency_key: key("packet-3"), system_id: r.id, as_of_seq: 25 })).status).toBe(404);  // entry 25 belongs to another record
  });

  it("the seeded stale document is flagged in a packet taken under v4, and not in one taken under v3", async () => {
    const w = world(), s = await w.start(), F = "sys-f";
    await w.call("POST", "/api/exports", s.cookie, { idempotency_key: key("f-v3"), system_id: F, as_of_seq: 16 });
    await w.call("POST", "/api/policy/4/effect", s.cookie, {});
    const seq = (await w.ws(s.cookie)).entries.filter((e: { system_id: string }) => e.system_id === F).at(-1).seq;
    await w.call("POST", "/api/exports", s.cookie, { idempotency_key: key("f-v4"), system_id: F, as_of_seq: seq });
    const ven03 = async (k: string) => (await w.call("GET", `/api/exports/${key(k)}`, s.cookie)).json.snapshot.evidence.find((e: { clause_id: string }) => e.clause_id === "VEN-03");
    expect(await ven03("f-v3")).toMatchObject({ reeval: false, stale: false });
    expect(await ven03("f-v4")).toMatchObject({ reeval: true, stale: true, document_id: "ev-15" });
  });
});

describe("operator ledger", () => {
  it("is closed without the token and shows the 30 USD cap with nothing spent", async () => {
    const w = world({ ADMIN_TOKEN: "t0ken" });
    expect((await w.call("GET", "/api/admin/ledger")).status).toBe(401);
    const ok = await w.call("GET", "/api/admin/ledger", undefined, undefined, { "X-Admin-Token": "t0ken" });
    expect(ok.json).toMatchObject({ budget: { cap_nano: 30_000_000_000, settled_nano: 0, reserved_nano: 0, kill: 0 }, key_configured: false });
  });
});

describe("atomic writes", () => {
  it("a failure in the middle of an approval leaves no partial record: no entry, no decision, no audit event, no version bump", async () => {
    const w = world(), s = await w.start(), B = "sys-b";
    const count = () => w.raw.prepare("SELECT (SELECT COUNT(*) FROM entries WHERE workspace_id = ?1) AS entries, (SELECT COUNT(*) FROM decisions WHERE workspace_id = ?1) AS decisions, (SELECT COUNT(*) FROM audit_events WHERE workspace_id = ?1) AS audit, (SELECT version FROM systems WHERE workspace_id = ?1 AND id = 'sys-b') AS version").get(s.ws);
    const before = count();
    // The entry insert comes first in the batch and succeeds; the decision insert after it is made to fail.
    w.raw.exec("CREATE TRIGGER boom BEFORE INSERT ON decisions BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const res = await w.call("POST", `/api/systems/${B}/decision`, s.cookie, { version: 1 });
    expect(res.status).toBe(500);
    expect(res.json.error.code).toBe("server_error");
    expect(count()).toEqual(before);
    expect(await w.state(s.cookie, B)).toMatchObject({ status: "Awaiting review", decisions: [] });
    // With the fault gone the same request, same version, goes through whole.
    w.raw.exec("DROP TRIGGER boom");
    expect((await w.call("POST", `/api/systems/${B}/decision`, s.cookie, { version: 1 })).status).toBe(201);
    expect(count()).toEqual({ entries: before!.entries as number + 1, decisions: before!.decisions as number + 1, audit: before!.audit as number + 1, version: 2 });
  });

  it("the version guard is inside the transaction: a writer that lost the race changes nothing", async () => {
    const w = world(), s = await w.start();
    // Simulate the race the early check cannot see: the version moves after the request read it.
    w.raw.exec("CREATE TRIGGER race BEFORE INSERT ON tx_guard BEGIN SELECT 1; END");
    const { fileRetention } = await import("./domain");
    const db = d1(w.env.DB), raw = w.raw;
    const x = { db, ws: s.ws, who: { id: "m-marguerite", display_name: "Marguerite St. John-Abernathy", role: "owner" as const, org_id: "org-legal", title: null }, now: new Date().toISOString(), tz: TIME_ZONE,
      batch: async (stmts: [string, ...unknown[]][]) => { raw.prepare("UPDATE systems SET version = 7 WHERE workspace_id = ? AND id = 'sys-e'").run(s.ws); return w.env.DB.batch(stmts.map(([sql, ...p]) => w.env.DB.prepare(sql).bind(...p))); } };
    await expect(fileRetention(x, "sys-e", { version: 1, period: "30 days", statement_date: "2026-11-20", source: "vendor email" })).rejects.toMatchObject({ status: 409, code: "version_conflict" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM entries WHERE workspace_id = ?").get(s.ws)).toEqual({ n: 32 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM evidence_versions WHERE workspace_id = ? AND evidence_key = 'retention_statement' AND system_id = 'sys-e'").get(s.ws)).toEqual({ n: 0 });
    expect(raw.prepare("SELECT version FROM systems WHERE workspace_id = ? AND id = 'sys-e'").get(s.ws)).toEqual({ version: 7 });
  });
});

describe("time zone", () => {
  it("a new entry is dated in the workspace's zone, and the instant is kept in UTC", async () => {
    const w = world(), s = await w.start();
    expect((await w.call("GET", "/api/session", s.cookie)).json).toMatchObject({ time_zone: "America/New_York", today: TODAY });
    await w.call("POST", "/api/systems/sys-b/decision", s.cookie, { version: 1 });
    const row = w.raw.prepare("SELECT entry_date, entry_time, created_at FROM entries WHERE workspace_id = ? ORDER BY seq DESC LIMIT 1").get(s.ws) as { entry_date: string; entry_time: string; created_at: string };
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect({ date: row.entry_date, time: row.entry_time }).toEqual(localParts(row.created_at, "America/New_York"));
    expect((await w.ws(s.cookie)).decisions.at(-1)).toMatchObject({ decided_date: row.entry_date, review_due_date: reviewDue(row.entry_date) });
  });
});

describe("incidents and follow-up", () => {
  const body = (version: number) => ({ version, what: "A summary was sent to the wrong client", discovered_date: "2026-11-27", follow_up: "Vendor to confirm how recipients are chosen", follow_up_owner: "Tobias Rennick", due_date: "2999-01-10" });
  it("filing an incident opens a finding with a dated follow-up; only a reviewer can close it", async () => {
    const w = world(), s = await w.start(), owner = await w.as(s.cookie, "m-tobias"), reader = await w.as(s.cookie, "m-philippa"), A = "sys-a";
    expect((await w.call("POST", `/api/systems/${A}/incidents`, reader, body(1))).status).toBe(403);
    expect((await w.call("POST", `/api/systems/${A}/incidents`, await w.as(s.cookie, "m-kwabena"), body(1))).status).toBe(403);
    expect((await w.call("POST", `/api/systems/${A}/incidents`, owner, { ...body(1), due_date: "2026-01-01" })).json.error.code).toBe("bad_date");
    expect((await w.call("POST", `/api/systems/${A}/incidents`, owner, { ...body(1), discovered_date: "2999-01-01" })).json.error.code).toBe("bad_date");
    const filed = await w.call("POST", `/api/systems/${A}/incidents`, owner, body(1));
    expect(filed.status).toBe(201);
    let v = await w.ws(owner);
    expect(v.entries.at(-1)).toMatchObject({ title: "Incident logged: A summary was sent to the wrong client", status: "Incident open", opens: ["INC-01"], evidence: ["INC-02"], actor_id: "m-tobias", origin: "human" });
    expect(v.incidents).toEqual([expect.objectContaining({ system_id: A, opened_seq: 33, follow_up_owner: "Tobias Rennick", due_date: "2999-01-10", filed_by: "m-tobias" })]);
    expect(stateAt(v.entries, Infinity, A)).toMatchObject({ status: "Incident open", open: ["INC-01"], decisions: ["dec-25"] });
    expect((await w.call("POST", `/api/systems/${A}/incidents`, owner, body(2))).json.error.code).toBe("incident_open");
    // Closing: the owner and the reader are refused, the reviewer is not. The earlier approval is still there.
    const close = (cookie: string) => w.call("POST", `/api/systems/${A}/findings/INC-01/close`, cookie, { version: 2, note: "Vendor fixed the recipient list on 28 November." });
    expect((await close(owner)).json.error).toMatchObject({ code: "forbidden", message: expect.stringMatching(/closed by a reviewer/) });
    expect((await close(reader)).status).toBe(403);
    expect((await close(s.cookie)).status).toBe(201);
    v = await w.ws(owner);
    expect(v.entries.at(-1)).toMatchObject({ closes: ["INC-01"], actor_id: "m-imogen", status: "Approved" });
    expect(stateAt(v.entries, Infinity, A)).toMatchObject({ status: "Approved", open: [], decisions: ["dec-25"] });
    expect((await w.call("POST", `/api/systems/${A}/findings/INC-01/close`, s.cookie, { version: 3, note: "again" })).json.error.code).toBe("not_open");
  });
});

describe("exception requests", () => {
  it("the owner asks with a scope and an expiry date; a reviewer's decision grants it and records owner, scope, expiry and policy version", async () => {
    const w = world(), s = await w.start(), owner = await w.as(s.cookie, "m-marguerite"), E = "sys-e";
    const ask = (cookie: string, extra: object = {}) => w.call("POST", `/api/systems/${E}/exception-requests`, cookie,
      { version: 1, clause_id: "RET-02", reason: "The vendor's written answer is promised for January.", scope: "Intake line only, calls from existing clients", lapses_date: "2999-01-31", ...extra });
    expect((await ask(s.cookie)).status).toBe(403);                               // a reviewer does not request for the owner
    expect((await ask(owner, { lapses_date: TODAY })).json.error.code).toBe("bad_date");
    expect((await ask(owner, { clause_id: "VEN-01" })).json.error.code).toBe("not_open");
    const asked = await ask(owner);
    expect(asked.status).toBe(201);
    expect(await w.state(owner, E)).toMatchObject({ status: "Exception requested", open: ["RET-02"], decisions: [] });
    // The owner cannot grant their own request.
    expect((await w.call("POST", `/api/systems/${E}/decision`, owner, { version: 2, exception_request_id: asked.json.request_id })).status).toBe(403);
    expect((await w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version: 2, exception_request_id: "exr_nope" })).json.error.code).toBe("no_request");
    const granted = await w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version: 2, exception_request_id: asked.json.request_id });
    expect(granted.status).toBe(201);
    const v = await w.ws(owner);
    expect(v.decisions.at(-1)).toMatchObject({ kind: "Approved with exception", decided_by: "m-imogen", owner_name: "Marguerite St. John-Abernathy", scope: "Intake line only, calls from existing clients",
      exception_clause: "RET-02", exception_reason: "The vendor's written answer is promised for January.", exception_lapses_date: "2999-01-31", policy_version: 3, policy_effective_date: "2026-09-01" });
    expect(v.entries.at(-1).title).toBe("Approved under policy v3 with one exception (RET-02 until 31 January 2999)");
    expect(stateAt(v.entries, Infinity, E)).toMatchObject({ status: "Approved", open: ["RET-02"] });
    // Granted once: the request is no longer pending, so it cannot be refused afterwards either.
    expect((await w.call("POST", `/api/systems/${E}/exception-requests/${asked.json.request_id}/refuse`, s.cookie, { version: 3, reason: "late" })).json.error.code).toBe("no_request");
    expect((await w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version: 3, exception_request_id: asked.json.request_id })).json.error.code).toBe("no_request");
  });
});

describe("refusing an exception request", () => {
  it("only a reviewer refuses; the request, the refusal and the open finding all stay on the record", async () => {
    const w = world(), s = await w.start(), owner = await w.as(s.cookie, "m-marguerite"), E = "sys-e";
    const asked = await w.call("POST", `/api/systems/${E}/exception-requests`, owner, { version: 1, clause_id: "RET-02", reason: "Vendor answer promised.", scope: "Intake line only", lapses_date: "2999-01-31" });
    const refuse = (cookie: string, version = 2) => w.call("POST", `/api/systems/${E}/exception-requests/${asked.json.request_id}/refuse`, cookie, { version, reason: "A retention period is needed before any approval." });
    expect((await refuse(owner)).status).toBe(403);
    expect((await refuse(await w.as(s.cookie, "m-philippa"))).status).toBe(403);
    expect((await refuse(s.cookie)).status).toBe(201);
    const v = await w.ws(s.cookie);
    expect(v.entries.at(-1)).toMatchObject({ title: "Exception refused: RET-02. A retention period is needed before any approval.", actor_id: "m-imogen", origin: "human", status: "Finding open" });
    expect(v.exception_requests).toHaveLength(1);
    expect(v.exception_refusals).toEqual([expect.objectContaining({ request_id: asked.json.request_id, refused_by: "m-imogen", refused_seq: v.entries.at(-1).seq })]);
    expect(stateAt(v.entries, Infinity, E)).toMatchObject({ status: "Finding open", open: ["RET-02"], decisions: [] });
    // Refused means no longer grantable, and not refusable twice. The owner can ask again.
    expect((await w.call("POST", `/api/systems/${E}/decision`, s.cookie, { version: 3, exception_request_id: asked.json.request_id })).json.error.code).toBe("no_request");
    expect((await refuse(s.cookie, 3)).json.error.code).toBe("no_request");
    expect((await w.call("POST", `/api/systems/${E}/exception-requests`, owner, { version: 3, clause_id: "RET-02", reason: "Second try.", scope: "Intake line only", lapses_date: "2999-01-31" })).status).toBe(201);
    expect(w.events(s.ws)).toContain("exception.refuse");
  });
});

describe("workspace time zone setting", () => {
  it("a reviewer changes the zone; new entries are dated in it and recorded days do not move", async () => {
    const w = world(), s = await w.start();
    const put = (cookie: string, time_zone: string) => w.call("PUT", "/api/workspace/settings", cookie, { time_zone });
    expect((await put(await w.as(s.cookie, "m-tobias"), "Asia/Kolkata")).status).toBe(403);
    expect((await put(await w.as(s.cookie, "m-philippa"), "Asia/Kolkata")).json.error.message).toMatch(/Readers can read them/);
    expect((await put(s.cookie, "Mars/Olympus")).json.error.code).toBe("bad_time_zone");
    const before = w.raw.prepare("SELECT seq, entry_date, entry_time FROM entries WHERE workspace_id = ? ORDER BY seq").all(s.ws);
    const ok = await put(s.cookie, "Pacific/Kiritimati");                    // UTC+14: as far ahead of New York as a zone gets
    expect(ok.status).toBe(200);
    const kiritimati = localParts(new Date(), "Pacific/Kiritimati").date;
    expect(ok.json).toEqual({ time_zone: "Pacific/Kiritimati", today: kiritimati });
    expect((await w.call("GET", "/api/session", s.cookie)).json).toMatchObject({ time_zone: "Pacific/Kiritimati", today: kiritimati });
    expect(w.raw.prepare("SELECT seq, entry_date, entry_time FROM entries WHERE workspace_id = ? ORDER BY seq").all(s.ws)).toEqual(before);
    await w.call("POST", "/api/systems/sys-b/decision", s.cookie, { version: 1 });
    const v = await w.ws(s.cookie);
    expect(v.entries.at(-1).entry_date).toBe(kiritimati);
    expect(v.decisions.at(-1)).toMatchObject({ decided_date: kiritimati, review_due_date: reviewDue(kiritimati) });
    expect(kiritimati >= TODAY).toBe(true);                                   // the same instant, the same or a later calendar day
    expect(w.events(s.ws)).toContain("workspace.time_zone");
    // Another workspace keeps its own zone.
    expect((await w.call("GET", "/api/session", (await w.start()).cookie)).json.time_zone).toBe("America/New_York");
  });
});

describe("client report", () => {
  const parse = (text: string) => text.trim().split("\r\n").map((line) => { const cells: string[] = []; line.replace(/("([^"]|"")*"|[^,]*)(,|$)/g, (_, c: string) => { cells.push(c.startsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c); return ""; }); return cells.slice(0, 10); });
  it("exports one formula-safe CSV row per client organisation, and reopens with the same numbers the screen computes", async () => {
    const w = world(), s = await w.start();
    // A hostile organisation name must not become a formula when the file is opened in a spreadsheet.
    w.raw.prepare("UPDATE organizations SET name = ? WHERE workspace_id = ? AND id = 'org-books'").run('=HYPERLINK("http://evil.example","Marlow, Street")', s.ws);
    const res = await w.call("GET", "/api/reports/clients.csv", s.cookie);
    expect(res.status).toBe(200);
    expect(res.res.headers.get("content-type")).toMatch(/text\/csv/);
    expect(res.res.headers.get("content-disposition")).toBe(`attachment; filename="proofline-clients-${TODAY}.csv"`);
    const rows = parse(res.text);
    expect(rows[0]).toEqual(["Client organisation", "Systems", "Approved", "Open findings", "Overdue reviews", "Overdue items", "Evidence on file (clauses)", "Evidence possible (clauses)", "Policy version", "As of"]);
    expect(rows).toHaveLength(5);
    expect(rows[1]!.slice(0, 4)).toEqual(["Harrow & Finch Creative Agency", "2", "1", "1"]);
    expect(rows[1]!.slice(6, 9)).toEqual(["23", "36", "v3"]);
    expect(rows[4]![0]).toBe(`'=HYPERLINK("http://evil.example","Marlow, Street")`);
    for (const r of rows.slice(1)) expect(r[0]).not.toMatch(/^[=+\-@]/);
    // An owner sees only their own client; a reader of the partner's workspace sees all four.
    const own = parse((await w.call("GET", "/api/reports/clients.csv", await w.as(s.cookie, "m-ngozi"))).text);
    expect(own.map((r) => r[0])).toEqual(["Client organisation", "Okonkwo-Lindqvist Dental Partnership"]);
    expect((await w.call("GET", "/api/reports/clients.csv")).status).toBe(401);
  });
});

describe("pilot interest", () => {
  const form = { email: "Ops.Lead@example.org", organisation: "Example Managed Services", note: "Eight clients, mostly meeting tools.", consent: true };
  it("stores a consented request privately, once per address, with no route that reads it back", async () => {
    const w = world();
    expect((await w.call("POST", "/api/pilot-interest", undefined, { ...form, consent: false })).status).toBe(400);
    expect((await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: "not-an-address" })).status).toBe(400);
    expect((await w.call("POST", "/api/pilot-interest", undefined, form)).status).toBe(201);
    expect((await w.call("POST", "/api/pilot-interest", undefined, form)).status).toBe(201);
    expect(w.raw.prepare("SELECT email, organisation, note, consent FROM pilot_interest").all()).toEqual([{ email: "ops.lead@example.org", organisation: "Example Managed Services", note: "Eight clients, mostly meeting tools.", consent: 1 }]);
    const s = await w.start();
    for (const path of ["/api/pilot-interest", "/api/pilot_interest", "/api/admin/pilot-interest"]) expect((await w.call("GET", path, s.cookie)).status).toBe(404);
    expect(JSON.stringify((await w.ws(s.cookie)))).not.toContain("example.org");
  });
  it("is capped per hour", async () => {
    const w = world();
    const from = (i: number) => ({ "CF-Connecting-IP": `203.0.113.${i}` });
    for (let i = 0; i < 20; i++) expect((await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: `p${i}@example.org` }, from(i))).status).toBe(201);
    const over = await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: "one-more@example.org" }, from(99));
    expect(over.status).toBe(429);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM pilot_interest").get()).toEqual({ n: 20 });
  });
  it("is capped per visitor, by a keyed hash and never the address itself", async () => {
    const w = world(), a = { "CF-Connecting-IP": "198.51.100.7" }, b = { "CF-Connecting-IP": "198.51.100.8" };
    for (let i = 0; i < 3; i++) expect((await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: `a${i}@example.org` }, a)).status).toBe(201);
    const fourth = await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: "a3@example.org" }, a);
    expect(fourth.status).toBe(429);
    expect(fourth.json.error.message).toMatch(/You have sent several requests/);
    expect((await w.call("POST", "/api/pilot-interest", undefined, { ...form, email: "b0@example.org" }, b)).status).toBe(201);   // another visitor is not affected
    const rows = w.raw.prepare("SELECT visitor_hash FROM pilot_interest").all() as { visitor_hash: string }[];
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.visitor_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(w.raw.prepare("SELECT * FROM pilot_interest").all())).not.toContain("198.51.100");
  });
});

describe("indexing", () => {
  it("only the marketing routes may be indexed", async () => {
    const w = world(), s = await w.start();
    for (const p of ["/", "/pricing", "/walkthrough"]) { const r = await w.call("GET", p); expect(r.status).toBe(200); expect(r.res.headers.get("x-robots-tag")).toBeNull(); }
    for (const p of ["/workspace", "/inbox", "/clients", "/settings", "/packet/abc"]) expect((await w.call("GET", p)).res.headers.get("x-robots-tag")).toBe("noindex");
    expect((await w.call("GET", "/api/session", s.cookie)).res.headers.get("x-robots-tag")).toBe("noindex");
    expect((await w.call("GET", "/")).res.headers.get("content-security-policy")).toMatch(/default-src 'self'/);
  });
});
