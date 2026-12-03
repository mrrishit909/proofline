// HTTP surface: same-origin /api/* plus the app shell. Contract: docs/API.md.
// Every handler below the session gate reads c.var.s and scopes its SQL by s.ws.
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { csv, d1, newId, readSession, sha256Hex, signSession, type Session } from "./lib";
import { type Ctx, DEFAULT_MODEL, Fail, MAX_CLAUSES, MAX_DOCUMENT_CHARS, RECORDED_LABEL, SAMPLE_REGISTRATION, type Sql, acceptProposal, approve, closeFinding, createExport, createProposalJob, dismissProposal, fileDocument, fileIncident, fileRetention, getJob,
  loadWorkspace, putPolicyInEffect, refuseException, registerSystem, reopen, requestException, runJob, savePolicyDraft, seedDemo, setTimeZone, wipeWorkspace } from "./domain";
import { PRICES, pricesStale } from "./meter";
import { PROPOSE_MAX_TOKENS } from "./propose";
import { EvalBody, runEval } from "./eval";
import { type Member, clientReport, fmtDate, localParts } from "./rules";
import { PARTNER, TIME_ZONE } from "./sample";

type Env = { ADMIN_TOKEN?: string; DB: D1Database; ASSETS: { fetch(req: Request | URL | string): Promise<Response> }; SESSION_SECRET?: string; ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string };
type Who = Session & { me: Member; db: Sql; tz: string };
type App = { Bindings: Env; Variables: { s: Who } };
type C = Context<App>;

const COOKIE = "pl_session";
const DEMO_TTL_MS = 24 * 3600 * 1000;
const PILOT_TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_DEMO_WORKSPACES = 400;   // refuse new demos beyond this until old ones expire
const MAX_BODY = 16 * 1024;
const APP_ROUTES = /^\/(|pricing|walkthrough|login|workspace|inbox|clients|settings|policy|packet\/[A-Za-z0-9_-]{1,64})$/;
const MARKETING = /^\/(|pricing|walkthrough)$/;      // the only routes a crawler may index
const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" };
const PILOT_PER_HOUR = 20;               // pilot-interest submissions accepted per hour, all visitors together
const PILOT_PER_VISITOR = 3;             // and per visitor, by a keyed hash of the network address

type Status = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 503;
const fail = (c: C, status: Status, code: string, message: string, extra: object = {}) => c.json({ error: { code, message, ...extra } }, status);
const now = () => new Date().toISOString();
// One D1 batch is one transaction. Every mutation in domain.ts commits through this.
const ctx = (c: C): Ctx => ({ db: c.var.s.db, ws: c.var.s.ws, who: c.var.s.me, now: now(), tz: c.var.s.tz,
  batch: (stmts) => c.env.DB.batch(stmts.map(([sql, ...p]) => c.env.DB.prepare(sql).bind(...p))) });
const audit = (db: Sql, ws: string, actor: string, action: string, subject: string) =>
  db.run("INSERT INTO audit_events (workspace_id, at, actor, action, subject) VALUES (?,?,?,?,?)", ws, now(), actor, action, subject);

async function body<S extends z.ZodType>(c: C, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; res: Response }> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, res: fail(c, 400, "bad_request", "The request body is not valid.", { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }) };
}
const Key = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const Version = z.number().int().min(1);
const Line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/, "One line only.");
const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Fixed-window counter (same mechanism as bidpilot): true while the key is within its allowance.
async function allowed(db: Sql, key: string, max: number, windowSec: number): Promise<boolean> {
  const t = Math.floor(Date.now() / 1000);
  await db.run(`INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1) ON CONFLICT(key) DO UPDATE SET
    count = CASE WHEN window_start + ?3 <= ?2 THEN 1 ELSE count + 1 END, window_start = CASE WHEN window_start + ?3 <= ?2 THEN ?2 ELSE window_start END`, key, t, windowSec);
  return ((await db.first<{ count: number }>("SELECT count FROM rate_limits WHERE key = ?", key))?.count ?? 0) <= max;
}
const ip = (c: C) => c.req.header("CF-Connecting-IP") ?? "local";
const sameText = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; };

async function startSession(c: C, s: Session) {
  setCookie(c, COOKIE, await signSession(c.env.SESSION_SECRET!, s), {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: Math.floor((s.exp - Date.now()) / 1000), secure: new URL(c.req.url).protocol === "https:" });
}

const app = new Hono<App>();

app.onError((e, c) => {
  if (e instanceof Fail) return fail(c, e.status, e.code, e.message, e.extra);
  console.error(e instanceof Error ? e.message : "error");
  return fail(c, 500, "server_error", "Something went wrong on the server. Reload before trying again.");
});
// 16 KB for every JSON route but one: a whole policy (up to 40 clauses) is allowed 64 KB.
const limit = (kb: number) => bodyLimit({ maxSize: kb * 1024, onError: (c) => c.json({ error: { code: "too_large", message: `The request body is larger than ${kb} KB.` } }, 413) });
const small = limit(MAX_BODY / 1024), policySized = limit(64);
app.use("/api/*", (c, next) => (c.req.path === "/api/policy/draft" ? policySized : small)(c, next));
app.use("/api/*", async (c, next) => {
  if (!c.env.SESSION_SECRET) return fail(c, 500, "not_configured", "SESSION_SECRET is not set on the server.");
  if (c.req.method !== "GET") {
    // Cookie auth: refuse cross-site writes outright.
    const origin = c.req.header("Origin");
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return fail(c, 403, "cross_origin", "Cross-site requests are not accepted.");
  }
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex");
  for (const [k, v] of Object.entries(HEADERS)) c.header(k, v);
});

/* ---------- public demo, no sign-up ---------- */

type MemberRow = Member & { kind?: Session["kind"] };
app.post("/api/demo/start", async (c) => {
  const b = await body(c, z.object({ role: z.enum(["owner", "reviewer", "reader"]).default("reviewer") }).default({ role: "reviewer" }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB);
  // Sweep expired demo workspaces, then refuse if the table is still full.
  const stale = await db.all<{ id: string }>("SELECT id FROM workspaces WHERE kind = 'demo' AND expires_at < ? LIMIT 20", now());
  for (const w of stale) await wipeWorkspace(db, w.id, true);
  const live = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM workspaces WHERE kind = 'demo'");
  if ((live?.n ?? 0) >= MAX_DEMO_WORKSPACES) return fail(c, 503, "demo_full", "The sample is at capacity. Try again later.");
  const ws = newId("demo"), exp = Date.now() + DEMO_TTL_MS;
  await db.run("INSERT INTO workspaces (id, name, kind, created_at, expires_at, time_zone) VALUES (?, ?, 'demo', ?, ?, ?)", ws, PARTNER, now(), new Date(exp).toISOString(), TIME_ZONE);
  const counts = await seedDemo(db, ws);
  const m = (await db.first<MemberRow>("SELECT id, display_name, role, org_id, title FROM members WHERE workspace_id = ? AND role = ? ORDER BY rowid LIMIT 1", ws, b.data.role))!;
  await startSession(c, { ws, member: m.id, role: m.role, kind: "demo", exp });
  await audit(db, ws, m.id, "demo.start", ws);
  return c.json({ workspace_id: ws, member: m, counts, expires_at: new Date(exp).toISOString() }, 201);
});

/* ---------- pilot sign-in ---------- */

// Invite codes are stored as SHA-256 hashes. An unknown workspace and a wrong code get the same answer.
app.post("/api/login", async (c) => {
  const b = await body(c, z.object({ workspace_id: z.string().trim().min(1).max(64), invite_code: z.string().trim().min(8).max(128) }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB);
  if (!(await allowed(db, `login:${ip(c)}:${b.data.workspace_id}`, 5, 900))) return fail(c, 429, "rate_limited", "Too many sign-in attempts. Wait 15 minutes and try again.");
  const members = await db.all<{ id: string; display_name: string; role: Session["role"]; invite_hash: string }>(
    "SELECT m.id, m.display_name, m.role, m.invite_hash FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND w.kind = 'pilot' AND m.invite_hash IS NOT NULL", b.data.workspace_id);
  const given = await sha256Hex(b.data.invite_code);
  let m: (typeof members)[number] | undefined;
  for (const x of members) if (sameText(x.invite_hash, given)) m = x;   // every row is compared: no early exit
  if (!m) return fail(c, 401, "bad_login", "That workspace and invite code do not match.");
  await startSession(c, { ws: b.data.workspace_id, member: m.id, role: m.role, kind: "pilot", exp: Date.now() + PILOT_TTL_MS });
  await audit(db, b.data.workspace_id, m.id, "auth.login", m.id);
  return c.json({ workspace_id: b.data.workspace_id, member: { id: m.id, display_name: m.display_name, role: m.role } });
});

app.post("/api/logout", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.json({ ok: true }); });

/* ---------- public: pilot interest. Stored privately; no route reads it back ---------- */

app.post("/api/pilot-interest", async (c) => {
  const b = await body(c, z.object({ email: z.string().trim().max(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter an email address."), organisation: Line(160), note: z.string().trim().max(1000).default(""),
    consent: z.literal(true, "Consent is needed to store your details.") }));
  if (!b.ok) return b.res;
  const db = d1(c.env.DB), t = now();
  const recent = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM pilot_interest WHERE at > ?", new Date(Date.now() - 3600_000).toISOString());
  if ((recent?.n ?? 0) >= PILOT_PER_HOUR) return fail(c, 429, "too_many", "Too many requests in the last hour. Try again later.");
  // Per visitor: the address is hashed with the server secret and only the hash is kept.
  const visitor = await sha256Hex(`${c.env.SESSION_SECRET}|${c.req.header("CF-Connecting-IP") ?? "unknown"}`);
  const mine = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM pilot_interest WHERE visitor_hash = ? AND at > ?", visitor, new Date(Date.now() - 3600_000).toISOString());
  if ((mine?.n ?? 0) >= PILOT_PER_VISITOR) return fail(c, 429, "too_many", "You have sent several requests in the last hour. Try again later.");
  // The same address twice is one request; the answer does not reveal whether it was already on file.
  await db.run("INSERT INTO pilot_interest (at, email, organisation, note, consent, visitor_hash) SELECT ?1, ?2, ?3, ?4, 1, ?5 WHERE NOT EXISTS (SELECT 1 FROM pilot_interest WHERE email = ?2)", t, b.data.email.toLowerCase(), b.data.organisation, b.data.note || null, visitor);
  return c.json({ received: true }, 201);
});

/* ---------- operator only: the product-wide spend ledger ---------- */

// Not part of any workspace and never linked from the app. Disabled (404) unless ADMIN_TOKEN is set as a secret.
async function notOperator(c: C): Promise<Response | null> {
  if (!c.env.ADMIN_TOKEN) return fail(c, 404, "not_found", "No such endpoint.");
  // Compare digests so the comparison does not depend on where the strings differ.
  if (await sha256Hex(c.req.header("X-Admin-Token") ?? "") !== await sha256Hex(c.env.ADMIN_TOKEN)) return fail(c, 401, "bad_token", "A valid X-Admin-Token header is required.");
  return null;
}

// Runs one labeled evaluation case through the metered Claude step and the review code. Writes no workspace data.
// Model-side failures answer 200 with ok: false; a refused paid call answers 402 with the reason as its code.
app.post("/api/admin/eval", async (c) => {
  const no = await notOperator(c);
  if (no) return no;
  const b = await body(c, EvalBody);
  if (!b.ok) return b.res;
  const r = await runEval(c.env, d1(c.env.DB), b.data, now());
  return c.json(r.body, r.status);
});

app.get("/api/admin/ledger", async (c) => {
  const no = await notOperator(c);
  if (no) return no;
  const db = d1(c.env.DB);
  return c.json({
    budget: await db.first("SELECT cap_nano, settled_nano, reserved_nano, kill FROM budget WHERE id = 1"),
    by_status: await db.all("SELECT status, COUNT(*) AS runs, COALESCE(SUM(reserved_nano), 0) AS reserved_nano, COALESCE(SUM(settled_nano), 0) AS settled_nano FROM ledger GROUP BY status ORDER BY status"),
    recent: await db.all("SELECT run_id, created_at, purpose, model, prompt_version, status, reserved_nano, settled_nano, input_tokens, output_tokens, stop_reason FROM ledger ORDER BY created_at DESC LIMIT 50"),
    key_configured: !!c.env.ANTHROPIC_API_KEY,
  });
});

/* ---------- session gate ---------- */

app.use("/api/*", async (c, next) => {
  if (/^\/api\/(demo\/start|login|logout|pilot-interest|admin\/)/.test(c.req.path)) return next();
  const s = await readSession(c.env.SESSION_SECRET!, getCookie(c, COOKIE));
  if (!s) return fail(c, 401, "no_session", "No session. Start the sample to continue.");
  const db = d1(c.env.DB);
  // Role and membership come from the database on every request, not from the cookie alone.
  const m = await db.first<MemberRow & { time_zone: string }>(
    "SELECT m.id, m.display_name, m.role, m.org_id, m.title, w.kind, w.time_zone FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.id = ?", s.ws, s.member);
  if (!m) return fail(c, 401, "no_session", "This sample workspace has expired. Start a new one.");
  const { kind, time_zone, ...me } = m;
  c.set("s", { ...s, role: m.role, kind: kind!, me, db, tz: time_zone });
  await next();
});

// A pilot workspace is live; the public sample is always recorded, whatever is bound to the deployment.
const mode = (c: C) => (c.var.s.kind === "pilot" ? "live" : "recorded");

// Whether a paid call could be made right now, and if not, exactly why. Nothing is offered in its place.
const LIVE_OFF: Record<string, string> = {
  demo: "The sample workspace never makes a paid call. It replays a recorded example.",
  no_key: "Live analysis is off: no Claude API key is bound to this deployment.",
  unknown_model: "Live analysis is off: the configured model is not in the pinned price table.",
  stale_prices: "Live analysis is off: the pinned price table is too old and must be rechecked before any paid call.",
  ledger_unavailable: "Live analysis is off: the spend ledger could not be read.",
  kill_switch: "Live analysis is off: the operator has switched paid analysis off.",
  cap_reached: "Live analysis is off: the product's spending cap has been reached.",
};
const liveModel = (c: C) => c.env.CLAUDE_MODEL ?? DEFAULT_MODEL;
async function liveState(c: C): Promise<{ available: boolean; reason: string | null; message: string | null }> {
  const off = (reason: string) => ({ available: false, reason, message: LIVE_OFF[reason]! });
  if (c.var.s.kind !== "pilot") return off("demo");
  if (!c.env.ANTHROPIC_API_KEY) return off("no_key");
  const price = PRICES.models[liveModel(c)];
  if (!price) return off("unknown_model");
  if (pricesStale()) return off("stale_prices");
  const b = await c.var.s.db.first<{ cap_nano: number; settled_nano: number; reserved_nano: number; kill: number }>("SELECT cap_nano, settled_nano, reserved_nano, kill FROM budget WHERE id = 1");
  if (!b) return off("ledger_unavailable");
  if (b.kill) return off("kill_switch");
  // The output allowance alone is the least one run reserves. If that does not fit under the cap, no run will.
  if (b.settled_nano + b.reserved_nano + PROPOSE_MAX_TOKENS * price.out > b.cap_nano) return off("cap_reached");
  return { available: true, reason: null, message: null };
}

app.post("/api/demo/reset", async (c) => {
  const s = c.var.s;
  if (s.kind !== "demo") return fail(c, 403, "not_demo", "Only a sample workspace can be reset.");
  const counts = await seedDemo(s.db, s.ws);
  // The acting member may have been removed and restored by the seed; the session stays valid because member IDs are fixed.
  await audit(s.db, s.ws, s.member, "demo.reset", s.ws);
  return c.json({ workspace_id: s.ws, counts });
});

// Lets a visitor try each role. Demo only: a pilot member's role is set by the partner, not chosen.
app.post("/api/demo/actor", async (c) => {
  const s = c.var.s;
  if (s.kind !== "demo") return fail(c, 403, "not_demo", "Only a sample workspace can switch actor.");
  const b = await body(c, z.object({ member_id: z.string().max(64) }));
  if (!b.ok) return b.res;
  const m = await s.db.first<Member>("SELECT id, display_name, role, org_id, title FROM members WHERE workspace_id = ? AND id = ?", s.ws, b.data.member_id);
  if (!m) return fail(c, 404, "not_found", "No such member in this workspace.");
  await startSession(c, { ws: s.ws, member: m.id, role: m.role, kind: "demo", exp: s.exp });
  await audit(s.db, s.ws, s.member, "demo.actor", m.id);
  return c.json({ member: m });
});

/* ---------- reads ---------- */

app.get("/api/session", async (c) => {
  const s = c.var.s;
  const w = await s.db.first<{ name: string; expires_at: string | null }>("SELECT name, expires_at FROM workspaces WHERE id = ?", s.ws);
  return c.json({ workspace: { id: s.ws, kind: s.kind, name: w?.name, expires_at: w?.expires_at }, member: s.me, analysis_mode: mode(c), live: await liveState(c), live_model: liveModel(c), recorded_label: RECORDED_LABEL,
    time_zone: s.tz, today: localParts(now(), s.tz).date });
});

app.get("/api/workspace", async (c) => c.json({ ...(await loadWorkspace(c.var.s.db, c.var.s.ws)), time_zone: c.var.s.tz, sample_registration: c.var.s.kind === "demo" ? SAMPLE_REGISTRATION : null }));

app.get("/api/audit", async (c) => {
  const s = c.var.s;
  return c.json({ events: await s.db.all(
    `SELECT a.id, a.at, a.action, a.subject, a.detail, COALESCE(m.display_name, a.actor) AS actor_name FROM audit_events a
     LEFT JOIN members m ON m.workspace_id = a.workspace_id AND m.id = a.actor WHERE a.workspace_id = ? ORDER BY a.id DESC LIMIT 50`, s.ws) });
});

/* ---------- records: role and ownership checks live in domain.ts and rules.ts ---------- */

app.post("/api/systems", async (c) => {
  const b = await body(c, z.object({ idempotency_key: Key, name: Line(120), description: z.string().trim().min(20).max(8000), statement_date: DateOnly.nullable().default(null) }));
  if (!b.ok) return b.res;
  const r = await registerSystem(ctx(c), { key: b.data.idempotency_key, name: b.data.name, description: b.data.description, statement_date: b.data.statement_date });
  return c.json(r, r.reused ? 200 : 201);
});

app.post("/api/systems/:id/proposal", async (c) => {
  const b = await body(c, z.object({ idempotency_key: Key }));
  if (!b.ok) return b.res;
  const s = c.var.s;
  if (mode(c) === "live") {
    const live = await liveState(c);
    if (!live.available) return fail(c, 422, "live_unavailable", live.message!, { reason: live.reason });
  }
  const r = await createProposalJob(ctx(c), c.req.param("id"), b.data.idempotency_key, mode(c));
  // A queued job whose first request died is picked up again here; runJob ignores anything not queued.
  const work = runJob(s.db, c.env, s.ws, r.job.id);
  let background = true;
  try { c.executionCtx.waitUntil(work); } catch { background = false; }   // no execution context outside the Workers runtime
  if (!background) await work;
  return c.json({ job: background ? r.job : await getJob(s.db, s.ws, r.job.id), reused: r.reused }, r.reused ? 200 : 202);
});

app.get("/api/jobs/:id", async (c) => {
  const job = await getJob(c.var.s.db, c.var.s.ws, c.req.param("id"));
  return job ? c.json({ job }) : fail(c, 404, "not_found", "No such job in this workspace.");
});

app.post("/api/jobs/:id/cancel", async (c) => {
  const s = c.var.s, id = c.req.param("id");
  if (s.role === "reader") return fail(c, 403, "forbidden", "Readers cannot cancel a job.");
  const job = await getJob(s.db, s.ws, id);
  if (!job) return fail(c, 404, "not_found", "No such job in this workspace.");
  const changed = await s.db.run("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE workspace_id = ? AND id = ? AND status IN ('queued','running')", now(), s.ws, id);
  if (changed !== 1) return fail(c, 409, "already_finished", `This job is already ${job.status}.`);
  await audit(s.db, s.ws, s.member, "job.cancel", id);
  return c.json({ job: await getJob(s.db, s.ws, id) });
});

app.post("/api/proposals/:id/accept", async (c) => {
  const b = await body(c, z.object({ version: Version }));
  return b.ok ? c.json(await acceptProposal(ctx(c), c.req.param("id"), b.data.version)) : b.res;
});

app.post("/api/proposals/:id/dismiss", async (c) => { await dismissProposal(ctx(c), c.req.param("id")); return c.json({ dismissed: true }); });

app.post("/api/systems/:id/evidence", async (c) => {
  const b = await body(c, z.object({ version: Version, kind: z.literal("retention_statement"), period: Line(60), statement_date: DateOnly, source: Line(60) }));
  return b.ok ? c.json(await fileRetention(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

// Any other evidence document as pasted text, with the date printed on it or none.
app.post("/api/systems/:id/documents", async (c) => {
  const b = await body(c, z.object({ version: Version, title: Line(160), body: z.string().trim().min(20).max(MAX_DOCUMENT_CHARS), statement_date: DateOnly.nullable().default(null) }));
  return b.ok ? c.json(await fileDocument(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

// A pilot customer's own policy, saved as the draft for the next version. The sample's policy is fixed.
app.put("/api/policy/draft", async (c) => {
  if (c.var.s.kind !== "pilot") return fail(c, 403, "not_pilot", "The sample workspace's policy is fixed. A pilot workspace enters its own.");
  const b = await body(c, z.object({ clauses: z.array(z.object({
    clause_id: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/, "Letters, digits, dot, dash or underscore; up to 32 characters."),
    title: Line(160), text: z.string().trim().min(1).max(1000),
    field: z.enum(["vendor", "purpose", "data", "scope", "retention"]).nullable().default(null),
    requires_dated: z.boolean().default(false), max_age_months: z.number().int().min(1).max(120).nullable().default(null),
  })).min(1).max(MAX_CLAUSES) }));
  return b.ok ? c.json(await savePolicyDraft(ctx(c), b.data.clauses)) : b.res;
});

app.post("/api/systems/:id/decision", async (c) => {
  const b = await body(c, z.object({ version: Version, exception: z.object({ clause_id: z.string().max(32), reason: Line(300), lapses_date: DateOnly }).optional(), exception_request_id: z.string().max(64).optional() })
    .refine((v) => !(v.exception && v.exception_request_id), "Send an exception or an exception request, not both."));
  return b.ok ? c.json(await approve(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

app.post("/api/systems/:id/incidents", async (c) => {
  const b = await body(c, z.object({ version: Version, what: Line(200), discovered_date: DateOnly, follow_up: Line(200), follow_up_owner: Line(120), due_date: DateOnly }));
  return b.ok ? c.json(await fileIncident(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

app.post("/api/systems/:id/findings/:clause/close", async (c) => {
  const b = await body(c, z.object({ version: Version, note: Line(200) }));
  return b.ok ? c.json(await closeFinding(ctx(c), c.req.param("id"), { ...b.data, clause_id: c.req.param("clause") }), 201) : b.res;
});

app.post("/api/systems/:id/exception-requests", async (c) => {
  const b = await body(c, z.object({ version: Version, clause_id: z.string().max(32), reason: Line(300), scope: Line(300), lapses_date: DateOnly }));
  return b.ok ? c.json(await requestException(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

app.post("/api/systems/:id/exception-requests/:rid/refuse", async (c) => {
  const b = await body(c, z.object({ version: Version, reason: Line(300) }));
  return b.ok ? c.json(await refuseException(ctx(c), c.req.param("id"), { ...b.data, request_id: c.req.param("rid") }), 201) : b.res;
});

app.put("/api/workspace/settings", async (c) => {
  const b = await body(c, z.object({ time_zone: z.string().trim().min(1).max(64) }));
  return b.ok ? c.json(await setTimeZone(ctx(c), b.data.time_zone)) : b.res;
});

app.post("/api/systems/:id/reopen", async (c) => {
  const b = await body(c, z.object({ version: Version, reason: Line(120) }));
  return b.ok ? c.json(await reopen(ctx(c), c.req.param("id"), b.data), 201) : b.res;
});

app.post("/api/policy/:v/effect", async (c) => {
  const v = Number(c.req.param("v"));
  if (!Number.isInteger(v)) return fail(c, 400, "bad_request", "Version must be a whole number.");
  return c.json(await putPolicyInEffect(ctx(c), v));
});

/* ---------- export: immutable redacted packets ---------- */

const exportRow = (s: Who, id: string) => s.db.first<{ id: string; system_id: string; as_of_seq: number; created_at: string; snapshot: string }>(
  "SELECT id, system_id, as_of_seq, created_at, snapshot FROM exports WHERE workspace_id = ? AND id = ?", s.ws, id);

app.post("/api/exports", async (c) => {
  const b = await body(c, z.object({ idempotency_key: Key, system_id: z.string().max(80), as_of_seq: z.number().int().min(1) }));
  if (!b.ok) return b.res;
  const r = await createExport(ctx(c), { key: b.data.idempotency_key, system_id: b.data.system_id, as_of_seq: b.data.as_of_seq }, c.var.s.kind === "demo");
  return c.json(r, r.reused ? 200 : 201);
});

app.get("/api/exports/:id", async (c) => {
  const e = await exportRow(c.var.s, c.req.param("id"));
  return e ? c.json({ id: e.id, created_at: e.created_at, sha256: await sha256Hex(e.snapshot), snapshot: JSON.parse(e.snapshot) }) : fail(c, 404, "not_found", "No such packet in this workspace.");
});

// The stored text, byte for byte, as a download.
app.get("/api/exports/:id/json", async (c) => {
  const e = await exportRow(c.var.s, c.req.param("id"));
  if (!e) return fail(c, 404, "not_found", "No such packet in this workspace.");
  const no = (JSON.parse(e.snapshot) as { system: { record_no: string } }).system.record_no;
  return c.body(e.snapshot, 200, { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="proofline-${no}-entry-${e.as_of_seq}-${e.id.slice(0, 8)}.json"` });
});

/* ---------- multi-client report for the partner ---------- */

// The same rows the Clients screen shows, from the same function. An owner gets only their own organization.
app.get("/api/reports/clients.csv", async (c) => {
  const s = c.var.s, day = localParts(now(), s.tz).date;
  const rows = clientReport(await loadWorkspace(s.db, s.ws), day).filter((r) => s.role !== "owner" || r.org_id === s.me.org_id);
  const out = csv([["Client organisation", "Systems", "Approved", "Open findings", "Overdue reviews", "Overdue items", "Evidence on file (clauses)", "Evidence possible (clauses)", "Policy version", "As of"],
    ...rows.map((r) => [r.name, r.systems, r.approved, r.open_findings, r.overdue_reviews, r.overdue_items, r.evidence_have, r.evidence_total, `v${r.policy_version}`, fmtDate(day)])]);
  return c.body(out, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="proofline-clients-${day}.csv"` });
});

app.all("/api/*", (c) => fail(c, 404, "not_found", "No such endpoint."));

// App shell: known routes get it with 200, everything else gets the same shell with a real 404 status.
app.get("*", async (c) => {
  const shell = await c.env.ASSETS.fetch(new URL("/", c.req.url));
  const path = new URL(c.req.url).pathname, known = APP_ROUTES.test(path);
  return new Response(shell.body, { status: known ? 200 : 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", ...HEADERS,
    ...(MARKETING.test(path) ? {} : { "X-Robots-Tag": "noindex" }) } });
});

export default app;
