// The pilot path: sign-in by invite code, an empty workspace, the customer's own policy, system and evidence,
// and the live proposal through the same routes the interface calls. The Anthropic SDK is mocked: nothing leaves this process.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ countTokens: vi.fn(), create: vi.fn(), made: 0 }));
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error { status?: number; }
  class Anthropic { static APIError = APIError; messages = { countTokens: sdk.countTokens, create: sdk.create }; constructor() { sdk.made++; } }
  return { default: Anthropic };
});

import app from "./index";
import { PROPOSE_SYSTEM } from "./propose";
import { localParts, stateAt } from "./rules";

const CODE = "invite-code-for-tests-only-0001", OTHER_CODE = "invite-code-for-tests-only-0002";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const NOTE = "Lexmere Review is supplied by Lexmere Ltd, Bristol.\nUploaded contracts are erased 30 days after the engagement ends.\nFiles are stored in the United Kingdom & backed up nightly.";
const POLICY = [
  { clause_id: "S-1", title: "Supplier is named", text: "The record names the company that supplies the tool.", field: "vendor" },
  { clause_id: "K-4", title: "Keeping period", text: "A dated statement says how long the tool keeps what it is given.", field: "retention", requires_dated: true },
  { clause_id: "L-2", title: "Storage country", text: "The record says in which country the tool stores data." },
];
// What the mocked model answers: grounded in the note above, with one invented quote.
const answer = {
  fields: {
    vendor: { value: "Lexmere Ltd", basis: "known", excerpt: "Lexmere Review is supplied by Lexmere Ltd, Bristol." },
    purpose: { value: "Contract review", basis: "inferred", excerpt: null },
    data: { value: null, basis: "unknown", excerpt: null },
    scope: { value: null, basis: "unknown", excerpt: null },
    retention: { value: "30 days after the engagement ends", basis: "known", excerpt: "Uploaded contracts are erased 30 days after the engagement ends." },
  },
  findings: [
    { clause_id: "S-1", assessment: "satisfied", document_id: null, excerpt: "Lexmere Review is supplied by Lexmere Ltd, Bristol.", missing: null, review_question: null },
    { clause_id: "K-4", assessment: "satisfied", document_id: null, excerpt: "Uploaded contracts are erased 30 days after the engagement ends.", missing: null, review_question: null },
    { clause_id: "L-2", assessment: "satisfied", document_id: null, excerpt: "Files are stored in Germany.", missing: null, review_question: null },
  ],
  embedded_instructions: [],
};
const reply = (a: unknown) => ({ content: [{ type: "text", text: JSON.stringify(a) }], usage: { input_tokens: 1200, output_tokens: 600 }, stop_reason: "end_turn", _request_id: "req_test" });

function world(extraEnv: Record<string, string> = { ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_MODEL: "claude-sonnet-5-5" }) {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync(new URL("../migrations", import.meta.url)).sort()) raw.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const DB = { prepare: (sql: string) => ({ bind: (...p: never[]) => ({
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...p).changes) } }),
    first: async () => raw.prepare(sql).get(...p) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...p) }),
  }) }),
  batch: async (stmts: { run(): Promise<unknown> }[]) => { raw.exec("BEGIN"); try { for (const st of stmts) await st.run(); raw.exec("COMMIT"); } catch (e) { raw.exec("ROLLBACK"); throw e; } } } as unknown as D1Database;
  const env = { DB, SESSION_SECRET: "s", ASSETS: { fetch: async () => new Response("shell") }, ...extraEnv };
  const call = async (method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers } }, env);
    const text = await res.text();
    return { status: res.status, res, text, json: (res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : null as any };  // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  // What scripts/create-pilot.mjs writes: an empty workspace, one organization, an owner, and only the hash of the code.
  const pilot = (ws: string, code = CODE, reviewerCode?: string) => {
    raw.prepare("INSERT INTO workspaces (id, name, kind, created_at, time_zone) VALUES (?, ?, 'pilot', '2026-12-01T00:00:00.000Z', 'Europe/London')").run(ws, `Pilot ${ws}`);
    raw.prepare("INSERT INTO organizations (workspace_id, id, name) VALUES (?, 'org-1', 'Ashgrove Solicitors')").run(ws);
    raw.prepare("INSERT INTO members (workspace_id, id, display_name, role, org_id, title, invite_hash) VALUES (?, 'm-owner', 'Rosalind Achterberg', 'owner', 'org-1', 'Owner', ?)").run(ws, sha(code));
    if (reviewerCode) raw.prepare("INSERT INTO members (workspace_id, id, display_name, role, org_id, title, invite_hash) VALUES (?, 'm-rev', 'Caspian Oyelaran', 'reviewer', NULL, 'Reviewer', ?)").run(ws, sha(reviewerCode));
  };
  const login = async (ws: string, code = CODE, from = "203.0.113.5") => {
    const r = await call("POST", "/api/login", undefined, { workspace_id: ws, invite_code: code }, { "CF-Connecting-IP": from });
    return { ...r, cookie: r.res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  const version = async (cookie: string, id: string) => (await call("GET", "/api/workspace", cookie)).json.systems.find((s: { id: string }) => s.id === id).version as number;
  // Sign in, enter the policy, put it into effect, register one system with its note. Returns the cookie and the system ID.
  const ready = async (ws = "pilot_a") => {
    pilot(ws);
    const { cookie } = await login(ws);
    await call("PUT", "/api/policy/draft", cookie, { clauses: POLICY });
    await call("POST", "/api/policy/1/effect", cookie, {});
    const reg = await call("POST", "/api/systems", cookie, { idempotency_key: `key-${ws}-system`, name: "Contract review (Lexmere)", description: NOTE, statement_date: "2026-11-20" });
    return { cookie, ws, id: reg.json.system.id as string, reg };
  };
  return { raw, env, call, pilot, login, version, ready };
}

beforeEach(() => {
  sdk.made = 0;
  sdk.countTokens.mockReset().mockResolvedValue({ input_tokens: 1300 });
  sdk.create.mockReset().mockResolvedValue(reply(answer));
});
afterEach(() => { vi.useRealTimers(); });

describe("sign in with an invite code", () => {
  it("a wrong code, an unknown workspace and a sample workspace all get the same answer", async () => {
    const w = world(); w.pilot("pilot_a");
    const demo = (await w.call("POST", "/api/demo/start", undefined, {})).json.workspace_id as string;
    const wrong = await w.login("pilot_a", "not-the-right-code");
    expect(wrong.status).toBe(401);
    expect(wrong.json.error).toEqual({ code: "bad_login", message: "That workspace and invite code do not match." });
    expect(wrong.cookie).toBe("");
    expect((await w.login("pilot_nope", CODE, "203.0.113.6")).json.error).toEqual(wrong.json.error);
    expect((await w.login(demo, CODE, "203.0.113.7")).json.error).toEqual(wrong.json.error);
    expect((await w.call("POST", "/api/login", undefined, { workspace_id: "pilot_a" })).status).toBe(400);
  });
  it("the right code starts a pilot session; only the hash of the code is ever stored", async () => {
    const w = world(); w.pilot("pilot_a");
    const ok = await w.login("pilot_a");
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ workspace_id: "pilot_a", member: { id: "m-owner", display_name: "Rosalind Achterberg", role: "owner" } });
    expect(ok.res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(ok.res.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);
    const s = (await w.call("GET", "/api/session", ok.cookie)).json;
    expect(s).toMatchObject({ workspace: { id: "pilot_a", kind: "pilot", name: "Pilot pilot_a", expires_at: null }, member: { role: "owner" }, analysis_mode: "live", time_zone: "Europe/London" });
    const dump = JSON.stringify(["members", "audit_events", "rate_limits", "workspaces"].map((t) => w.raw.prepare(`SELECT * FROM ${t}`).all()));
    expect(dump).not.toContain(CODE);
    expect(dump).toContain(sha(CODE));
    expect(w.raw.prepare("SELECT action FROM audit_events WHERE workspace_id = 'pilot_a'").all()).toEqual([{ action: "auth.login" }]);
  });
  it("is rate limited per visitor and workspace: the sixth attempt in 15 minutes is refused even with the right code", async () => {
    const w = world(); w.pilot("pilot_a");
    for (let i = 0; i < 5; i++) expect((await w.login("pilot_a", `wrong-code-${i}-xxxxxxxx`)).status).toBe(401);
    const sixth = await w.login("pilot_a", CODE);
    expect(sixth.status).toBe(429);
    expect(sixth.json.error.code).toBe("rate_limited");
    expect(sixth.cookie).toBe("");
    expect((await w.login("pilot_a", CODE, "198.51.100.9")).status).toBe(200);            // another visitor is not locked out
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16 * 60 * 1000 });
    expect((await w.login("pilot_a", CODE)).status).toBe(200);                              // the window passes
  });
  it("sign out clears the cookie, and without it nothing in the workspace answers", async () => {
    const w = world(); w.pilot("pilot_a");
    const { cookie } = await w.login("pilot_a");
    const out = await w.call("POST", "/api/logout", cookie);
    expect(out.status).toBe(200);
    expect(out.res.headers.get("set-cookie")).toMatch(/pl_session=;.*Max-Age=0/i);
    expect((await w.call("GET", "/api/session")).status).toBe(401);
    expect((await w.call("GET", "/api/workspace")).status).toBe(401);
  });
  it("a pilot workspace is not swept or reset like a sample", async () => {
    const w = world(); w.pilot("pilot_a");
    const { cookie } = await w.login("pilot_a");
    await w.call("POST", "/api/demo/start", undefined, {});
    expect(w.raw.prepare("SELECT kind, expires_at FROM workspaces WHERE id = 'pilot_a'").get()).toEqual({ kind: "pilot", expires_at: null });
    expect((await w.call("POST", "/api/demo/reset", cookie)).json.error.code).toBe("not_demo");
    expect((await w.call("POST", "/api/demo/actor", cookie, { member_id: "m-owner" })).json.error.code).toBe("not_demo");
  });
});

describe("an empty workspace and the customer's own input", () => {
  it("starts with no sample data at all", async () => {
    const w = world(); w.pilot("pilot_a");
    const { cookie } = await w.login("pilot_a");
    const v = (await w.call("GET", "/api/workspace", cookie)).json;
    for (const k of ["systems", "entries", "policy_versions", "clauses", "decisions", "evidence", "findings", "proposals", "jobs", "exports"]) expect(v[k], k).toEqual([]);
    expect(v.organizations).toEqual([{ id: "org-1", name: "Ashgrove Solicitors" }]);
    expect(v.sample_registration).toBeNull();
    // Nothing can be registered before a policy is in effect.
    expect((await w.call("POST", "/api/systems", cookie, { idempotency_key: "key-too-early", name: "Tool", description: NOTE })).json.error.code).toBe("no_policy");
  });
  it("the owner of a one-person pilot enters the policy with clause IDs, fields and dated flags, then puts it into effect", async () => {
    const w = world(); w.pilot("pilot_a");
    const { cookie } = await w.login("pilot_a");
    const put = (clauses: unknown) => w.call("PUT", "/api/policy/draft", cookie, { clauses });
    expect((await put([])).status).toBe(400);
    expect((await put([{ clause_id: "bad id!", title: "t", text: "x" }])).status).toBe(400);
    expect((await put(Array.from({ length: 41 }, (_, i) => ({ clause_id: `C-${i}`, title: "t", text: "x" })))).status).toBe(400);
    expect((await put([POLICY[0], POLICY[0]])).json.error.code).toBe("duplicate_clause");
    expect((await put([POLICY[0], { ...POLICY[2], field: "vendor" }])).json.error.code).toBe("duplicate_field");
    expect((await put([{ ...POLICY[0], text: "x".repeat(1001) }])).status).toBe(400);
    const saved = await put(POLICY);
    expect(saved.json).toEqual({ version: 1, clauses: 3 });
    // Saving again replaces the draft; it does not pile up versions.
    expect((await put([...POLICY, { clause_id: "X-9", title: "Extra", text: "Dropped again below." }])).json).toEqual({ version: 1, clauses: 4 });
    expect((await put(POLICY)).json).toEqual({ version: 1, clauses: 3 });
    let v = (await w.call("GET", "/api/workspace", cookie)).json;
    expect(v.policy_versions).toEqual([{ version: 1, status: "draft", effective_date: null, put_in_effect_by: null }]);
    expect(v.clauses.map((c: { clause_id: string; field: string | null; requires_dated: number }) => [c.clause_id, c.field, c.requires_dated])).toEqual([["S-1", "vendor", 0], ["K-4", "retention", 1], ["L-2", null, 0]]);
    const today = localParts(new Date(), "Europe/London").date;
    expect((await w.call("POST", "/api/policy/1/effect", cookie, {})).json).toEqual({ version: 1, effective_date: today, affected: [] });
    v = (await w.call("GET", "/api/workspace", cookie)).json;
    expect(v.policy_versions).toEqual([{ version: 1, status: "in_effect", effective_date: today, put_in_effect_by: "m-owner" }]);
    // The next save is a draft of v2 and leaves v1 as it is.
    expect((await put(POLICY.slice(0, 2))).json).toEqual({ version: 2, clauses: 2 });
    expect((await w.call("GET", "/api/workspace", cookie)).json.clauses.filter((c: { policy_version: number }) => c.policy_version === 1)).toHaveLength(3);
  });
  it("where a reviewer exists the owner does not keep the policy, and the sample's policy cannot be edited at all", async () => {
    const w = world(); w.pilot("pilot_b", CODE, OTHER_CODE);
    const owner = (await w.login("pilot_b")).cookie, reviewer = (await w.login("pilot_b", OTHER_CODE)).cookie;
    const refused = await w.call("PUT", "/api/policy/draft", owner, { clauses: POLICY });
    expect(refused.status).toBe(403);
    expect(refused.json.error.message).toMatch(/Policy versions are issued by the reviewing partner/);
    expect((await w.call("PUT", "/api/policy/draft", reviewer, { clauses: POLICY })).status).toBe(200);
    const demo = (await w.call("POST", "/api/demo/start", undefined, {})).res.headers.get("set-cookie")!.split(";")[0]!;
    expect((await w.call("PUT", "/api/policy/draft", demo, { clauses: POLICY })).json.error.code).toBe("not_pilot");
  });
  it("registers one system and files dated evidence documents as pasted text, within size limits", async () => {
    const w = world(), r = await w.ready();
    expect(r.reg.status).toBe(201);
    expect(r.reg.json.system).toMatchObject({ record_no: "PL-0001", org_id: "org-1", owner_id: "m-owner" });
    const doc = (extra: object, version?: number) => w.version(r.cookie, r.id).then((v) => w.call("POST", `/api/systems/${r.id}/documents`, r.cookie, { version: version ?? v, title: "Hosting statement", body: "Lexmere hosts all customer files in the United Kingdom.", statement_date: "2026-11-25", ...extra }));
    expect((await doc({ body: "short" })).status).toBe(400);
    expect((await doc({ body: "x".repeat(12_001) })).status).toBe(400);
    expect((await doc({ statement_date: "2999-01-01" })).json.error.code).toBe("bad_date");
    expect((await doc({}, 99)).status).toBe(409);
    const first = await doc({});
    expect(first.status).toBe(201);
    const second = await doc({ body: "Lexmere hosts all customer files in the United Kingdom and Ireland.", statement_date: null });
    const v = (await w.call("GET", "/api/workspace", r.cookie)).json;
    const docs = v.evidence.filter((e: { evidence_key: string }) => e.evidence_key === "document:hosting-statement");
    expect(docs.map((e: { version: number; statement_date: string | null; supersedes_id: string | null }) => [e.version, e.statement_date, e.supersedes_id])).toEqual([[1, "2026-11-25", null], [2, null, first.json.evidence_id]]);
    expect(v.entries.at(-1)).toMatchObject({ title: "Evidence filed: Hosting statement (undated), replacing version 1", origin: "human", actor_id: "m-owner", evidence_id: second.json.evidence_id, evidence: [] });
    expect(stateAt(v.entries, Infinity, r.id)).toMatchObject({ status: "Registered" });
    expect((await w.call("POST", "/api/systems/" + r.id + "/documents", r.cookie, { version: 1, title: "T", body: "x".repeat(17_000) })).status).toBe(413);
  });
});

describe("tenant boundary", () => {
  it("one pilot workspace cannot read or change another, and neither can the sample", async () => {
    const w = world(), a = await w.ready("pilot_a");
    w.pilot("pilot_b", OTHER_CODE);
    const b = (await w.login("pilot_b", OTHER_CODE)).cookie;
    const demo = (await w.call("POST", "/api/demo/start", undefined, { role: "owner" })).res.headers.get("set-cookie")!.split(";")[0]!;
    await w.call("POST", "/api/exports", a.cookie, { idempotency_key: "key-export-a", system_id: a.id, as_of_seq: 1 });
    for (const other of [b, demo]) {
      const seen = (await w.call("GET", "/api/workspace", other)).json;
      expect(JSON.stringify(seen)).not.toContain("Lexmere");
      expect(seen.systems.some((s: { id: string }) => s.id === a.id)).toBe(false);
      expect((await w.call("POST", `/api/systems/${a.id}/documents`, other, { version: 1, title: "Planted", body: "This text should never be stored anywhere." })).status).toBe(404);
      expect((await w.call("POST", `/api/systems/${a.id}/proposal`, other, { idempotency_key: "key-cross-tenant" })).status).toBe(404);
      expect((await w.call("GET", "/api/exports/key-export-a", other)).status).toBe(404);
      expect((await w.call("GET", "/api/exports/key-export-a/json", other)).status).toBe(404);
    }
    expect((await w.call("GET", "/api/exports/key-export-a", a.cookie)).status).toBe(200);
    // The same invite code does not open another workspace.
    expect((await w.login("pilot_b", CODE, "203.0.113.50")).status).toBe(401);
    // The pilot sees nothing of the sample either.
    expect((await w.call("GET", "/api/workspace", a.cookie)).json.entries).toHaveLength(1);
    expect(sdk.made).toBe(0);
  });
});

describe("the live proposal, through the routes the interface calls", () => {
  it("runs on the customer's policy and documents with the configured model, and the result is reviewed, labeled live and accepted by a named person", async () => {
    const w = world(), r = await w.ready();
    await w.call("POST", `/api/systems/${r.id}/documents`, r.cookie, { version: await w.version(r.cookie, r.id), title: "Hosting statement", body: "Lexmere hosts all customer files in the United Kingdom.", statement_date: "2026-11-25" });
    expect((await w.call("GET", "/api/session", r.cookie)).json).toMatchObject({ analysis_mode: "live", live: { available: true, reason: null, message: null }, live_model: "claude-sonnet-5-5" });
    expect(sdk.made).toBe(0);                                                  // registering and filing made no call
    const job = await w.call("POST", `/api/systems/${r.id}/proposal`, r.cookie, { idempotency_key: "key-live-run-1" });
    expect(job.status).toBe(202);
    expect(job.json.job).toMatchObject({ status: "reviewable", mode: "live" });
    expect(JSON.parse(job.json.job.result)).toMatchObject({ run_id: "pilot_a:key-live-run-1", model: "claude-sonnet-5-5", prompt_version: "propose-v3", documents_read: 2, satisfied: 2, missing_evidence: 1, unverified: 1 });

    // One paid call, built by the live builder from this workspace's own policy and both current documents, newest first.
    expect(sdk.create).toHaveBeenCalledTimes(1);
    const sent = sdk.create.mock.calls[0]![0], user = sent.messages[0].content as string;
    expect(sent).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 4000, system: PROPOSE_SYSTEM });
    expect(user).toContain('<clause id="K-4" title="Keeping period" answers_field="retention" requires_dated_statement="true">');
    expect(user).toContain('<today time_zone="Europe/London">');
    expect(user.indexOf("Hosting statement")).toBeLessThan(user.indexOf("Vendor note for Contract review (Lexmere)"));
    expect(user).toContain("stored in the United Kingdom &amp; backed up nightly");
    expect(user).not.toContain("Minutely");                                    // nothing of the sample is in a pilot's prompt

    // The proposal is live, verified by the same review code, and waits for a person.
    const v = (await w.call("GET", "/api/workspace", r.cookie)).json, p = v.proposals[0];
    expect(p).toMatchObject({ mode: "live", model: "claude-sonnet-5-5", prompt_version: "propose-v3", status: "proposed" });
    expect(JSON.stringify(p)).not.toMatch(/recorded/i);
    expect(p.payload.fields.retention).toMatchObject({ value: "30 days after the engagement ends", basis: "known", excerpt_status: "verified" });
    expect(p.payload.findings.map((f: { clause_id: string; assessment: string; excerpt_status: string }) => [f.clause_id, f.assessment, f.excerpt_status])).toEqual([["S-1", "satisfied", "verified"], ["K-4", "satisfied", "verified"], ["L-2", "missing_evidence", "not_found"]]);
    expect(v.entries).toHaveLength(2);                                         // nothing from the model is in the history yet
    expect(w.raw.prepare("SELECT purpose, model, status, settled_nano FROM ledger").all()).toEqual([{ purpose: "propose", model: "claude-sonnet-5-5", status: "settled", settled_nano: 1200 * 2000 + 600 * 10000 }]);

    // Accepted by the named owner; then exported. The packet says nothing about a sample or a recording.
    const acc = await w.call("POST", `/api/proposals/key-live-run-1/accept`, r.cookie, { version: await w.version(r.cookie, r.id) });
    expect(acc.status).toBe(200);
    const after = (await w.call("GET", "/api/workspace", r.cookie)).json, e = after.entries.at(-1);
    expect(e).toMatchObject({ origin: "ai_accepted", actor_id: "m-owner", run_id: "pilot_a:key-live-run-1", evidence: ["S-1", "K-4"] });
    expect(stateAt(after.entries, Infinity, r.id)!.fields).toMatchObject({ vendor: ["Lexmere Ltd", "known"], retention: ["30 days after the engagement ends", "known"], data: [null, "unknown"] });
    await w.call("POST", "/api/exports", r.cookie, { idempotency_key: "key-export-live", system_id: r.id, as_of_seq: e.seq });
    const packet = (await w.call("GET", "/api/exports/key-export-live", r.cookie)).json.snapshot;
    expect(packet).toMatchObject({ sample: false, note: null, partner: "Pilot pilot_a", organization: "Ashgrove Solicitors", system: { record_no: "PL-0001" } });
    expect(JSON.stringify(packet)).not.toMatch(/Recorded example|Calder Row/);
    expect(packet.history.at(-1).mark).toBe("AI-suggested, accepted by [name redacted]");
  });
  it("a rejected proposal adds nothing to the record", async () => {
    const w = world(), r = await w.ready();
    await w.call("POST", `/api/systems/${r.id}/proposal`, r.cookie, { idempotency_key: "key-live-run-2" });
    expect((await w.call("POST", "/api/proposals/key-live-run-2/dismiss", r.cookie)).json).toEqual({ dismissed: true });
    const v = (await w.call("GET", "/api/workspace", r.cookie)).json;
    expect([v.entries.length, v.proposals.length, v.findings.length]).toEqual([1, 0, 0]);
    expect(w.raw.prepare("SELECT action FROM audit_events WHERE workspace_id = 'pilot_a' ORDER BY id DESC LIMIT 1").get()).toEqual({ action: "proposal.dismiss" });
  });
  it("the public sample stays recorded and makes no call, whatever key and model are bound", async () => {
    const w = world();
    const start = await w.call("POST", "/api/demo/start", undefined, { role: "owner" }), demo = start.res.headers.get("set-cookie")!.split(";")[0]!;
    const s = (await w.call("GET", "/api/session", demo)).json;
    expect(s).toMatchObject({ analysis_mode: "recorded", live: { available: false, reason: "demo", message: "The sample workspace never makes a paid call. It replays a recorded example." }, recorded_label: "Recorded example, not a live analysis" });
    const sample = (await w.call("GET", "/api/workspace", demo)).json.sample_registration;
    const reg = await w.call("POST", "/api/systems", demo, { idempotency_key: "key-demo-system", ...sample });
    const job = await w.call("POST", `/api/systems/${reg.json.system.id}/proposal`, demo, { idempotency_key: "key-demo-job" });
    expect(job.json.job).toMatchObject({ status: "reviewable", mode: "recorded" });
    expect((await w.call("GET", "/api/workspace", demo)).json.proposals[0]).toMatchObject({ mode: "recorded", model: "recorded-fixture" });
    expect(sdk.made).toBe(0);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
  });
});

describe("when live analysis is off, the exact reason is given and no call is made", () => {
  const off = async (w: ReturnType<typeof world>, reason: string, message: RegExp) => {
    const r = await w.ready();
    const s = (await w.call("GET", "/api/session", r.cookie)).json;
    expect(s.analysis_mode).toBe("live");                                      // a pilot is never quietly given the recorded example
    expect(s.live).toMatchObject({ available: false, reason });
    expect(s.live.message).toMatch(message);
    const job = await w.call("POST", `/api/systems/${r.id}/proposal`, r.cookie, { idempotency_key: `key-off-${reason}` });
    expect(job.status).toBe(422);
    expect(job.json.error).toMatchObject({ code: "live_unavailable", reason, message: s.live.message });
    const v = (await w.call("GET", "/api/workspace", r.cookie)).json;
    expect([v.jobs.length, v.proposals.length]).toEqual([0, 0]);
    expect(sdk.made).toBe(0);
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
  };
  it("no key", async () => off(world({}), "no_key", /no Claude API key is bound to this deployment/));
  it("kill switch", async () => { const w = world(); w.raw.exec("UPDATE budget SET kill = 1"); await off(w, "kill_switch", /operator has switched paid analysis off/); });
  it("cap reached", async () => { const w = world(); w.raw.exec("UPDATE budget SET settled_nano = cap_nano - 1000"); await off(w, "cap_reached", /spending cap has been reached/); });
  it("stale prices", async () => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-06-01T12:00:00Z") }); await off(world(), "stale_prices", /price table is too old/); });
  it("a model that is not in the price table", async () => off(world({ ANTHROPIC_API_KEY: "test-key-not-real", CLAUDE_MODEL: "claude-made-up-9" }), "unknown_model", /not in the pinned price table/));
  it("prompt too large: the job fails with that code after the free token count, and nothing is reserved or sent", async () => {
    const w = world(), r = await w.ready();
    sdk.countTokens.mockResolvedValue({ input_tokens: 250_000 });
    const job = await w.call("POST", `/api/systems/${r.id}/proposal`, r.cookie, { idempotency_key: "key-too-large" });
    expect(job.json.job).toMatchObject({ status: "failed", error: "prompt_too_large", mode: "live" });
    expect(sdk.create).not.toHaveBeenCalled();
    expect(w.raw.prepare("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 0 });
    expect((await w.call("GET", "/api/workspace", r.cookie)).json.proposals).toEqual([]);
  });
  it("a provider failure fails the job in words and adds nothing; the reservation is held", async () => {
    const w = world(), r = await w.ready();
    sdk.create.mockRejectedValueOnce(new Error("connection reset"));
    const job = await w.call("POST", `/api/systems/${r.id}/proposal`, r.cookie, { idempotency_key: "key-provider-down" });
    expect(job.json.job).toMatchObject({ status: "failed", error: "provider_error" });
    expect(w.raw.prepare("SELECT status FROM ledger").all()).toEqual([{ status: "unknown" }]);
    expect((await w.call("GET", "/api/workspace", r.cookie)).json.entries).toHaveLength(1);
  });
});
