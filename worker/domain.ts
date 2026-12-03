// Demo seed, the workspace view, every mutation of a record, the proposal job and packet snapshots.
// Every query here is scoped by workspace_id. History is only ever appended to.
import { z } from "zod";
import recorded from "../fixtures/recorded-proposal.json";
import { type d1, newId, sha256Hex } from "./lib";
import { PaidCallRefused, meteredClaude } from "./meter";
import { type EvidenceDoc, PROMPT_VERSION, PROPOSED_FIELDS, Proposal, type Reviewed, acceptancePlan, proposalRequest, reviewProposal, withinBudget } from "./propose";
import { type Action, type Change, type Clause, type Decision, type Entry, type EvidenceVersion, type ExceptionRefusal, type ExceptionRequest, FIELDS, type FieldKey, INCIDENT_CLAUSE, type Incident, type Member, type PolicyVersion,
  RE_EVALUATION, type System, added, affectedByPolicy, approvalBlock, cannot, decisionsAt, effectiveDateProblem, effectiveVersion, evidenceFlags, fmtDate, isDate, isTimeZone, localParts, namesToRedact,
  nextEvidenceVersion, pendingRequest, redactDeep, reviewDue, reworded, stateAt, statusAfterClose, statusAfterFiling } from "./rules";
import { type FindingRow, PARTNER, SAMPLE_COUNTS, sampleRows } from "./sample";

export type Sql = ReturnType<typeof d1>;
export const RECORDED_LABEL = recorded.label;
export const SAMPLE_REGISTRATION = { name: recorded.input.name, description: recorded.input.description, statement_date: "2026-11-24" };
export const DEFAULT_MODEL = "claude-haiku-5-5";
const LIVE_TIMEOUT_MS = 90_000;

// Thrown by a mutation; the HTTP layer turns it into the error shape in docs/API.md.
export class Fail extends Error {
  constructor(public status: 403 | 404 | 409 | 422, public code: string, message: string, public extra: object = {}) { super(message); }
}
export type Who = Member;
export type Stmt = [sql: string, ...params: unknown[]];
// now: the instant, ISO 8601 UTC. tz: the workspace's stated time zone, in which calendar days are read. batch: one D1 transaction.
export type Ctx = { db: Sql; ws: string; who: Who; now: string; tz: string; batch: (stmts: Stmt[]) => Promise<unknown> };
const today = (x: Ctx) => localParts(x.now, x.tz).date;

/* ---------- demo workspace: disposable, idempotent seed, reset ---------- */

const WS_TABLES = ["audit_events", "exception_refusals", "exception_requests", "incidents", "exports", "proposals", "jobs", "findings", "decisions", "entries", "evidence_versions", "policy_clauses", "policy_versions", "systems", "members", "organizations"];

export async function wipeWorkspace(db: Sql, ws: string, andWorkspace = false) {
  for (const t of WS_TABLES) await db.run(`DELETE FROM ${t} WHERE workspace_id = ?`, ws);
  if (andWorkspace) await db.run("DELETE FROM workspaces WHERE id = ?", ws);
}

const j = (v: unknown) => (v == null || (Array.isArray(v) && !v.length) ? null : JSON.stringify(v));
const ENTRY_COLS = ["seq", "system_id", "entry_date", "entry_time", "title", "actor_id", "origin", "ai_source", "policy_version", "status", "changes", "evidence", "opens", "answers", "closes", "evidence_id", "decision_id", "run_id", "created_at"];
const DECISION_COLS = ["id", "system_id", "entry_seq", "kind", "decided_by", "owner_name", "scope", "policy_version", "policy_effective_date", "decided_date", "decided_time", "review_due_date",
  "exception_clause", "exception_reason", "exception_lapses_date", "supersedes_id"];
const entryRow = (e: Entry, created_at: string) => ({ ...e, changes: j(e.changes), evidence: j(e.evidence), opens: j(e.opens), answers: j(e.answers), closes: j(e.closes), created_at });

// Restores the committed sample. Safe to run again; refuses anything that is not a demo workspace.
export async function seedDemo(db: Sql, ws: string): Promise<Record<string, number>> {
  const w = await db.first<{ kind: string }>("SELECT kind FROM workspaces WHERE id = ?", ws);
  if (w?.kind !== "demo") throw new Error("seed refused: not a demo workspace");
  await wipeWorkspace(db, ws);
  // One statement per table: rows travel as a single JSON parameter (D1 allows 100 bound parameters per statement).
  const load = (table: string, cols: string[], rows: object[]) => db.run(
    `INSERT INTO ${table} (workspace_id, ${cols.join(", ")}) SELECT ?1, ${cols.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?2)`, ws, JSON.stringify(rows));
  const s = sampleRows();
  return {
    organizations: await load("organizations", ["id", "name"], s.organizations),
    members: await load("members", ["id", "display_name", "role", "org_id", "title", "contact"], s.members),
    systems: await load("systems", ["id", "record_no", "org_id", "name", "owner_id", "created_at"], s.systems),
    policy_versions: await load("policy_versions", ["version", "status", "effective_date", "put_in_effect_by"], s.policy_versions),
    policy_clauses: await load("policy_clauses", ["policy_version", "clause_id", "position", "title", "text", "max_age_months", "field", "requires_dated"], s.clauses),
    evidence_versions: await load("evidence_versions", ["id", "system_id", "evidence_key", "version", "title", "body", "statement_date", "source", "filed_by", "filed_at", "supersedes_id"], s.evidence),
    entries: await load("entries", ENTRY_COLS, s.entries.map((e) => entryRow(e, e.entry_date))),
    decisions: await load("decisions", DECISION_COLS, s.decisions),
    findings: await load("findings", ["id", "system_id", "clause_id", "opened_seq", "origin", "assessment", "evidence_id", "excerpt", "excerpt_status", "missing", "review_question", "run_id"], s.findings),
  };
}
export { SAMPLE_COUNTS };

/* ---------- the workspace view: everything the as-of desk folds over ---------- */

export type Job = { id: string; kind: string; status: "queued" | "running" | "reviewable" | "failed" | "cancelled"; mode: "live" | "recorded"; input: string; error: string | null; result: string | null; created_at: string; updated_at: string };
export type ProposalRow = { id: string; system_id: string; status: "proposed" | "accepted" | "dismissed"; mode: "live" | "recorded"; run_id: string; model: string; prompt_version: string;
  policy_version: number; evidence_id: string; payload: Reviewed; created_at: string };
export type ExportMeta = { id: string; system_id: string; as_of_seq: number; created_at: string };
export type Workspace = Awaited<ReturnType<typeof loadWorkspace>>;

const parseEntry = (r: Record<string, unknown>): Entry => ({ ...(r as unknown as Entry), changes: r.changes ? JSON.parse(r.changes as string) : null,
  evidence: JSON.parse((r.evidence as string) ?? "[]"), opens: JSON.parse((r.opens as string) ?? "[]"), answers: JSON.parse((r.answers as string) ?? "[]"), closes: JSON.parse((r.closes as string) ?? "[]") });

export async function loadWorkspace(db: Sql, ws: string) {
  // ponytail: one read of the whole history, capped at 2000 entries. Page by seq cursor when a workspace outgrows that.
  const entries = (await db.all<Record<string, unknown>>(
    `SELECT seq, system_id, entry_date, entry_time, title, actor_id, origin, ai_source, policy_version, status, changes, evidence, opens, answers, closes, evidence_id, decision_id, run_id
     FROM entries WHERE workspace_id = ? ORDER BY seq LIMIT 2000`, ws)).map(parseEntry);
  const proposals = (await db.all<Omit<ProposalRow, "payload"> & { payload: string }>(
    "SELECT id, system_id, status, mode, run_id, model, prompt_version, policy_version, evidence_id, payload, created_at FROM proposals WHERE workspace_id = ? AND status = 'proposed' ORDER BY created_at", ws))
    .map((p) => ({ ...p, payload: JSON.parse(p.payload) as Reviewed }));
  return {
    organizations: await db.all<{ id: string; name: string }>("SELECT id, name FROM organizations WHERE workspace_id = ? ORDER BY rowid", ws),
    members: await db.all<Member>("SELECT id, display_name, role, org_id, title FROM members WHERE workspace_id = ? ORDER BY rowid", ws),
    systems: await db.all<System>("SELECT id, record_no, org_id, name, owner_id, version FROM systems WHERE workspace_id = ? ORDER BY record_no", ws),
    policy_versions: await db.all<PolicyVersion>("SELECT version, status, effective_date, put_in_effect_by FROM policy_versions WHERE workspace_id = ? ORDER BY version", ws),
    clauses: await db.all<Clause>("SELECT policy_version, clause_id, position, title, text, max_age_months, field, requires_dated FROM policy_clauses WHERE workspace_id = ? ORDER BY policy_version, position", ws),
    entries,
    decisions: await db.all<Decision>(`SELECT ${DECISION_COLS.join(", ")} FROM decisions WHERE workspace_id = ? ORDER BY entry_seq`, ws),
    evidence: await db.all<EvidenceVersion>("SELECT id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, supersedes_id FROM evidence_versions WHERE workspace_id = ? ORDER BY filed_at, rowid", ws),
    findings: await db.all<FindingRow>("SELECT id, system_id, clause_id, opened_seq, origin, assessment, evidence_id, excerpt, excerpt_status, missing, review_question, run_id FROM findings WHERE workspace_id = ? ORDER BY opened_seq", ws),
    proposals,
    jobs: await db.all<Job>("SELECT id, kind, status, mode, input, error, result, created_at, updated_at FROM jobs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 20", ws),
    incidents: await db.all<Incident>("SELECT id, system_id, opened_seq, what, discovered_date, follow_up, follow_up_owner, due_date, filed_by FROM incidents WHERE workspace_id = ? ORDER BY opened_seq", ws),
    exception_requests: await db.all<ExceptionRequest>("SELECT id, system_id, clause_id, reason, scope, lapses_date, requested_by, requested_seq FROM exception_requests WHERE workspace_id = ? ORDER BY requested_seq", ws),
    exception_refusals: await db.all<ExceptionRefusal>("SELECT request_id, system_id, refused_by, refused_seq, reason FROM exception_refusals WHERE workspace_id = ? ORDER BY refused_seq", ws),
    exports: await db.all<ExportMeta>("SELECT id, system_id, as_of_seq, created_at FROM exports WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50", ws),
  };
}

/* ---------- mutation plumbing: every write of history goes through one atomic batch ---------- */

function allow(x: Ctx, action: Action, ctx: { owner_id?: string; filed_by?: string[]; solo?: boolean } = {}) {
  const why = cannot(action, x.who, ctx);
  if (why) throw new Fail(403, "forbidden", why);
}

const stale = (s: System) => new Fail(409, "version_conflict", "This record changed since you opened it. Reload it and try again.", { current_version: s.version });
// version: the one the caller read. A stale one is refused before anything else is checked; the guard in the batch settles a true race.
async function systemOf(x: Ctx, id: string, version?: number): Promise<System> {
  const s = await x.db.first<System>("SELECT id, record_no, org_id, name, owner_id, version FROM systems WHERE workspace_id = ? AND id = ?", x.ws, id);
  if (!s) throw new Fail(404, "not_found", "No such system in this workspace.");
  if (version !== undefined && version !== s.version) throw stale(s);
  return s;
}

type NewEntry = Partial<Entry> & { system_id: string; title: string; origin: Entry["origin"]; policy_version: number };
// The seq of the entry this batch appended last, for rows that point at it.
const LAST_SEQ = "(SELECT MAX(seq) FROM entries WHERE workspace_id = ?)";

// Statements collected here are sent to D1 as one batch, which is one transaction: a decision, its history entry
// and its audit event are all written or none is. Nothing in this file writes history any other way.
class Tx {
  private stmts: Stmt[] = [];
  constructor(private x: Ctx) {}
  run(sql: string, ...params: unknown[]) { this.stmts.push([sql, ...params]); return this; }
  // Optimistic concurrency inside the transaction: if the version the caller read is gone, the guard insert violates
  // its CHECK and the whole batch rolls back. Otherwise the version is bumped.
  claim(s: System, version: number) {
    this.run("INSERT INTO tx_guard (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM systems WHERE workspace_id = ? AND id = ? AND version = ?)", this.x.ws, s.id, version);
    return this.run("UPDATE systems SET version = version + 1 WHERE workspace_id = ? AND id = ?", this.x.ws, s.id);
  }
  // seq is allocated inside the INSERT, so entries are totally ordered per workspace.
  entry(e: NewEntry) {
    const x = this.x, local = localParts(x.now, x.tz);
    const r = entryRow({ seq: 0, entry_date: local.date, entry_time: local.time, actor_id: e.origin === "rule" ? null : x.who.id, ai_source: null, status: null, changes: null,
      evidence: [], opens: [], answers: [], closes: [], evidence_id: null, decision_id: null, run_id: null, ...e }, x.now) as unknown as Record<string, unknown>;
    const cols = ENTRY_COLS.filter((c) => c !== "seq");
    return this.run(`INSERT INTO entries (workspace_id, seq, ${cols.join(", ")}) SELECT ?1, COALESCE(MAX(seq), 0) + 1, ${cols.map((_, i) => `?${i + 2}`).join(", ")} FROM entries WHERE workspace_id = ?1`,
      x.ws, ...cols.map((c) => r[c] ?? null));
  }
  audit(action: string, subject: string, detail?: object) {
    return this.run("INSERT INTO audit_events (workspace_id, at, actor, action, subject, detail) VALUES (?,?,?,?,?,?)", this.x.ws, this.x.now, this.x.who.id, action, subject, detail ? JSON.stringify(detail) : null);
  }
  async commit(s?: System): Promise<number> {
    try { await this.x.batch(this.stmts); }
    catch (e) { if (s && /stale_version/.test(e instanceof Error ? e.message : "")) throw stale(s); throw e; }
    const row = s ? await this.x.db.first<{ seq: number }>("SELECT MAX(seq) AS seq FROM entries WHERE workspace_id = ? AND system_id = ?", this.x.ws, s.id) : null;
    return row?.seq ?? 0;
  }
}

async function policyNow(x: Ctx) {
  const versions = await x.db.all<PolicyVersion>("SELECT version, status, effective_date, put_in_effect_by FROM policy_versions WHERE workspace_id = ? ORDER BY version", x.ws);
  const pv = effectiveVersion(versions, today(x));
  if (!pv) throw new Fail(422, "no_policy", "No policy version is in effect in this workspace.");
  const clauses = await x.db.all<Clause>("SELECT policy_version, clause_id, position, title, text, max_age_months, field, requires_dated FROM policy_clauses WHERE workspace_id = ? AND policy_version = ? ORDER BY position", x.ws, pv.version);
  return { versions, pv, clauses, has: (id: string) => clauses.some((c) => c.clause_id === id), title: (id: string) => clauses.find((c) => c.clause_id === id)?.title ?? "" };
}
// Two statements, not one with "? IS NULL OR": the per-record form then uses the entries_system index instead of walking the workspace.
const ENTRY_READ = "SELECT seq, system_id, entry_date, entry_time, title, actor_id, origin, ai_source, policy_version, status, changes, evidence, opens, answers, closes, evidence_id, decision_id, run_id FROM entries";
const entriesOf = async (x: Ctx, systemId?: string) => (systemId
  ? await x.db.all<Record<string, unknown>>(`${ENTRY_READ} WHERE workspace_id = ? AND system_id = ? ORDER BY seq`, x.ws, systemId)
  : await x.db.all<Record<string, unknown>>(`${ENTRY_READ} WHERE workspace_id = ? ORDER BY seq`, x.ws)).map(parseEntry);
const stateOf = async (x: Ctx, s: System) => stateAt(await entriesOf(x, s.id), Infinity, s.id)!;

/* ---------- register a system: the owner supplies the tool description ---------- */

export async function registerSystem(x: Ctx, a: { key: string; name: string; description: string; statement_date: string | null }) {
  allow(x, "register");
  if (!x.who.org_id) throw new Fail(422, "no_organization", "This member does not belong to a client organization.");
  if (a.statement_date && (!isDate(a.statement_date) || a.statement_date > today(x))) throw new Fail(422, "bad_date", "The date on the note must be a real date that is not in the future.");
  const id = `sys_${a.key}`;
  const existing = () => x.db.first<System>("SELECT id, record_no, org_id, name, owner_id, version FROM systems WHERE workspace_id = ? AND id = ?", x.ws, id);
  const had = await existing();
  if (had) return { system: had, reused: true };
  const { pv, has } = await policyNow(x);
  const evidence_id = newId("ev");
  const contact = await x.db.first<{ contact: string | null }>("SELECT contact FROM members WHERE workspace_id = ? AND id = ?", x.ws, x.who.id);
  const changes: Partial<Record<FieldKey, Change>> = { system: [a.name, "known"], owner: [x.who.display_name, "known"], contact: contact?.contact ? [contact.contact, "known"] : [null, "unknown"] };
  const tx = new Tx(x)
    // The record number is allocated in the same statement that inserts the row. A repeated key fails the primary key and rolls everything back.
    .run(`INSERT INTO systems (workspace_id, id, record_no, org_id, name, owner_id, created_at)
          SELECT ?1, ?2, 'PL-' || printf('%04d', COALESCE(MAX(CAST(SUBSTR(record_no, 4) AS INTEGER)), 0) + 1), ?3, ?4, ?5, ?6 FROM systems WHERE workspace_id = ?1`, x.ws, id, x.who.org_id, a.name, x.who.id, x.now)
    .run("INSERT INTO evidence_versions (workspace_id, id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, filed_at) VALUES (?,?,?,'vendor_note',1,?,?,?,?,?,?)",
      x.ws, evidence_id, id, `Vendor note for ${a.name}`, a.description, a.statement_date, "tool description supplied by the owner", x.who.id, x.now)
    .entry({ system_id: id, title: `System registered: ${a.name}`, origin: "human", policy_version: pv.version, status: "Registered", changes,
      evidence: ["INV-01", "OWN-01", ...(contact?.contact ? ["OWN-02"] : [])].filter(has), evidence_id })
    .audit("system.register", id);
  try { await tx.commit(); }
  catch (e) { const now = await existing(); if (now) return { system: now, reused: true }; throw e; }
  const system = (await existing())!;
  return { system, reused: false, seq: (await x.db.first<{ seq: number }>("SELECT MAX(seq) AS seq FROM entries WHERE workspace_id = ? AND system_id = ?", x.ws, id))!.seq };
}

/* ---------- the proposal job: recorded or live, one review path ---------- */

export const getJob = (db: Sql, ws: string, id: string) =>
  db.first<Job>("SELECT id, kind, status, mode, input, error, result, created_at, updated_at FROM jobs WHERE workspace_id = ? AND id = ?", ws, id);
// Every current evidence document for a system, newest first. A version that a later one supersedes is not current.
const currentEvidence = (db: Sql, ws: string, systemId: string) => db.all<EvidenceDoc & { evidence_key: string }>(
  `SELECT id, title, body, statement_date, evidence_key FROM evidence_versions e WHERE workspace_id = ?1 AND system_id = ?2
     AND NOT EXISTS (SELECT 1 FROM evidence_versions n WHERE n.workspace_id = e.workspace_id AND n.supersedes_id = e.id)
   ORDER BY filed_at DESC, rowid DESC`, ws, systemId);
// The recorded example was written for one input: the sample vendor note and nothing else on file.
export const recordedFor = (docs: { evidence_key: string; body: string }[]) => docs.length === 1 && docs[0]!.evidence_key === "vendor_note" && docs[0]!.body === recorded.input.description;

export async function createProposalJob(x: Ctx, systemId: string, key: string, mode: "live" | "recorded") {
  const s = await systemOf(x, systemId);
  allow(x, "propose", { owner_id: s.owner_id });
  const input = JSON.stringify({ system_id: systemId });
  // The same key, or any run still in flight for this system, returns the existing job.
  const existing = await getJob(x.db, x.ws, key) ?? await x.db.first<Job>(
    "SELECT id, kind, status, mode, input, error, result, created_at, updated_at FROM jobs WHERE workspace_id = ? AND status IN ('queued','running') AND input = ?", x.ws, input);
  if (existing) return { job: existing, reused: true };
  const docs = await currentEvidence(x.db, x.ws, systemId);
  if (!docs.length) throw new Fail(422, "no_evidence", "This record has no evidence on file to read.");
  if (mode === "recorded" && !recordedFor(docs)) throw new Fail(422, "no_recording", "No recorded example exists for this text, and live analysis is not available in this workspace. Use the sample vendor note unchanged to see the recorded example.");
  await x.db.run("INSERT OR IGNORE INTO jobs (workspace_id, id, kind, status, input, mode, created_at, updated_at) VALUES (?, ?, 'propose', 'queued', ?, ?, ?, ?)", x.ws, key, input, mode, x.now, x.now);
  await x.db.run("INSERT INTO audit_events (workspace_id, at, actor, action, subject, detail) VALUES (?,?,?,?,?,?)", x.ws, x.now, x.who.id, "job.create", key, JSON.stringify({ system_id: systemId, mode }));
  return { job: (await getJob(x.db, x.ws, key))!, reused: false };
}

class JobFailure extends Error { constructor(public code: string) { super(code); } }

export async function runJob(db: Sql, env: { ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string }, ws: string, id: string): Promise<void> {
  const now = () => new Date().toISOString();
  if (await db.run("UPDATE jobs SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'queued'", now(), ws, id) !== 1) return;
  const job = (await getJob(db, ws, id))!;
  const { system_id } = JSON.parse(job.input) as { system_id: string };
  try {
    const sys = await db.first<System>("SELECT id, record_no, org_id, name, owner_id, version FROM systems WHERE workspace_id = ? AND id = ?", ws, system_id);
    const all = await currentEvidence(db, ws, system_id);
    if (!sys || !all.length) throw new JobFailure("no_evidence");
    // Whole documents, newest first, up to the budget. What did not fit is named to the model and to the reviewer.
    const { included, omitted } = withinBudget(all);
    if (!included.length) throw new JobFailure("evidence_too_large");
    const versions = await db.all<PolicyVersion>("SELECT version, status, effective_date, put_in_effect_by FROM policy_versions WHERE workspace_id = ?", ws);
    const tz = (await db.first<{ time_zone: string }>("SELECT time_zone FROM workspaces WHERE id = ?", ws))?.time_zone ?? "UTC";
    const today = localParts(now(), tz).date;
    const pv = effectiveVersion(versions, today);
    if (!pv) throw new JobFailure("no_policy");
    const clauses = await db.all<Clause>("SELECT policy_version, clause_id, position, title, text, max_age_months, field, requires_dated FROM policy_clauses WHERE workspace_id = ? AND policy_version = ? ORDER BY position", ws, pv.version);

    let out: Proposal, runId: string, model: string;
    if (job.mode === "recorded") {
      if (!recordedFor(all)) throw new JobFailure("no_recording");
      out = Proposal.parse(recorded.output); runId = `recorded:${id}`; model = recorded.model;
    } else {
      runId = `${ws}:${id}`; model = env.CLAUDE_MODEL ?? DEFAULT_MODEL;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // A timeout fails the job here. The ledger keeps the reservation until the call settles or a person reconciles it.
      const r = await Promise.race([
        meteredClaude(env, db, { runId, purpose: "propose", model,
          ...proposalRequest({ systemName: sys.name, today, timeZone: tz, policyVersion: pv.version, policyEffectiveDate: pv.effective_date, clauses, documents: included, omitted }) }),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new JobFailure("timeout")), LIVE_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
      if (!r.ok) throw new JobFailure(r.reason);
      out = Proposal.parse(r.data);
    }
    // Cancelled while the work was in flight: the proposal is not stored.
    if ((await getJob(db, ws, id))?.status !== "running") return;
    const reviewed = reviewProposal(out, { policyVersion: pv.version, clauses, documents: included, omitted: omitted.map((d) => d.title), today });
    const count = (a: string) => reviewed.findings.filter((f) => f.assessment === a).length;
    await db.run("UPDATE proposals SET status = 'dismissed', decided_at = ? WHERE workspace_id = ? AND system_id = ? AND status = 'proposed'", now(), ws, system_id);
    await db.run("INSERT INTO proposals (workspace_id, id, system_id, status, mode, run_id, model, prompt_version, policy_version, evidence_id, payload, created_at) VALUES (?,?,?,'proposed',?,?,?,?,?,?,?,?)",
      ws, id, system_id, job.mode, runId, model, PROMPT_VERSION, pv.version, included[0]!.id, JSON.stringify(reviewed), now());
    const result = { run_id: runId, model, prompt_version: PROMPT_VERSION, policy_version: pv.version, documents_read: included.length, documents_omitted: omitted.length, findings: reviewed.findings.length,
      satisfied: count("satisfied"), gap: count("gap"), missing_evidence: count("missing_evidence"), stale_evidence: count("stale_evidence"), contradiction: count("contradiction"), rejected: reviewed.rejected.length,
      unverified: reviewed.findings.filter((f) => f.excerpt && f.excerpt_status !== "verified").length, unknown_fields: PROPOSED_FIELDS.filter((k) => reviewed.fields[k].basis === "unknown") };
    await db.run("UPDATE jobs SET status = 'reviewable', result = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running'", JSON.stringify(result), now(), ws, id);
  } catch (e) {
    // Only a short code is stored: provider messages can carry document text.
    const code = e instanceof JobFailure ? e.code : e instanceof PaidCallRefused ? e.reason : e instanceof z.ZodError ? "malformed" : "provider_error";
    await db.run("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running'", code, now(), ws, id);
  }
}

async function proposalOf(x: Ctx, id: string) {
  const p = await x.db.first<{ id: string; system_id: string; status: string; run_id: string; policy_version: number; evidence_id: string; payload: string }>(
    "SELECT id, system_id, status, run_id, policy_version, evidence_id, payload FROM proposals WHERE workspace_id = ? AND id = ?", x.ws, id);
  if (!p) throw new Fail(404, "not_found", "No such proposal in this workspace.");
  if (p.status !== "proposed") throw new Fail(409, "already_decided", `This proposal was already ${p.status}.`);
  return { ...p, reviewed: JSON.parse(p.payload) as Reviewed };
}

// A person accepts the proposal: only then does anything the model wrote enter the history, marked as AI-suggested and accepted by them.
export async function acceptProposal(x: Ctx, id: string, version: number) {
  const p = await proposalOf(x, id), s = await systemOf(x, p.system_id, version);
  allow(x, "propose", { owner_id: s.owner_id });
  const { pv, has } = await policyNow(x);
  const plan = acceptancePlan(p.reviewed);
  const opens = plan.opens.filter((f) => has(f.clause_id));
  const changes = Object.fromEntries(PROPOSED_FIELDS.map((k) => [k, [p.reviewed.fields[k].value, p.reviewed.fields[k].basis]])) as Partial<Record<FieldKey, Change>>;
  const unknown = PROPOSED_FIELDS.filter((k) => p.reviewed.fields[k].basis === "unknown");
  const tx = new Tx(x).claim(s, version)
    .entry({ system_id: s.id, title: `Inventory entry proposed from the vendor note${unknown.length ? `; ${unknown.join(" and ")} left unknown` : ""}`, origin: "ai_accepted",
      ai_source: p.reviewed.documents.length > 1 ? `${p.reviewed.documents.length} evidence documents on file` : "the vendor note supplied by the owner", policy_version: pv.version, changes, evidence: plan.evidenced.filter(has), evidence_id: p.evidence_id, run_id: p.run_id,
      status: opens.length ? null : "Awaiting review" });
  for (const f of opens) tx
    .entry({ system_id: s.id, title: `Finding opened: ${f.clause_id} ${f.clause_title}`, origin: "ai_accepted", ai_source: `policy clause ${f.clause_id} and the vendor note`,
      policy_version: pv.version, opens: [f.clause_id], status: "Finding open", run_id: p.run_id })
    .run(`INSERT INTO findings (workspace_id, id, system_id, clause_id, opened_seq, origin, assessment, evidence_id, excerpt, excerpt_status, missing, review_question, run_id) VALUES (?,?,?,?,${LAST_SEQ},'model',?,?,?,?,?,?,?)`,
      x.ws, newId("f"), s.id, f.clause_id, x.ws, f.assessment, f.evidence_id ?? p.evidence_id, f.excerpt, f.excerpt_status, f.missing ?? f.note, f.review_question, p.run_id);
  tx.run("UPDATE proposals SET status = 'accepted', decided_by = ?, decided_at = ? WHERE workspace_id = ? AND id = ? AND status = 'proposed'", x.who.id, x.now, x.ws, id)
    .audit("proposal.accept", id, { system_id: s.id, findings_opened: opens.map((f) => f.clause_id) });
  return { seq: await tx.commit(s) };
}

export async function dismissProposal(x: Ctx, id: string) {
  const p = await proposalOf(x, id), s = await systemOf(x, p.system_id);
  allow(x, "propose", { owner_id: s.owner_id });
  await new Tx(x).run("UPDATE proposals SET status = 'dismissed', decided_by = ?, decided_at = ? WHERE workspace_id = ? AND id = ? AND status = 'proposed'", x.who.id, x.now, x.ws, id)
    .audit("proposal.dismiss", id, { system_id: s.id }).commit();
}

/* ---------- evidence intake: a dated retention statement ---------- */

export async function fileRetention(x: Ctx, systemId: string, a: { version: number; period: string; statement_date: string; source: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "file", { owner_id: s.owner_id });
  if (!isDate(a.statement_date) || a.statement_date > today(x)) throw new Fail(422, "bad_date", "The date on the statement must be a real date that is not in the future.");
  const { pv, has } = await policyNow(x);
  const state = await stateOf(x, s);
  const existing = await x.db.all<EvidenceVersion>("SELECT id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, supersedes_id FROM evidence_versions WHERE workspace_id = ? AND system_id = ?", x.ws, s.id);
  const next = nextEvidenceVersion(existing, s.id, "retention_statement"), evidence_id = newId("ev");
  const value = `${a.period}, per ${a.source} dated ${fmtDate(a.statement_date)}`;
  const answers = state.open.includes("RET-02") ? ["RET-02"] : [];
  const seq = await new Tx(x).claim(s, a.version)
    .run("INSERT INTO evidence_versions (workspace_id, id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, filed_at, supersedes_id) VALUES (?,?,?,'retention_statement',?,?,?,?,?,?,?,?)",
      x.ws, evidence_id, s.id, next.version, `Retention statement: ${a.period}`, `Retention period: ${value}.`, a.statement_date, a.source, x.who.id, x.now, next.supersedes_id)
    .entry({ system_id: s.id, title: `Retention statement added: ${a.period} (statement dated ${fmtDate(a.statement_date)})`, origin: "human", policy_version: pv.version,
      changes: { retention: [value, "known"] }, evidence: ["RET-02"].filter(has), answers, evidence_id, status: statusAfterFiling(state.open, [...state.answered, ...answers]) })
    .audit("evidence.file", evidence_id, { system_id: s.id, supersedes: next.supersedes_id })
    .commit(s);
  return { seq, evidence_id };
}

// Any other evidence document, pasted as text with the date printed on it (or none). It makes no claim about a clause:
// which clauses it speaks to is for the proposal step and a person to say. The same title filed again is a new version.
export const MAX_DOCUMENT_CHARS = 12_000;
export async function fileDocument(x: Ctx, systemId: string, a: { version: number; title: string; body: string; statement_date: string | null }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "file", { owner_id: s.owner_id });
  if (a.statement_date && (!isDate(a.statement_date) || a.statement_date > today(x))) throw new Fail(422, "bad_date", "The date on the document must be a real date that is not in the future.");
  const { pv } = await policyNow(x);
  const key = `document:${a.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "untitled"}`;
  const existing = await x.db.all<EvidenceVersion>("SELECT id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, supersedes_id FROM evidence_versions WHERE workspace_id = ? AND system_id = ?", x.ws, s.id);
  const next = nextEvidenceVersion(existing, s.id, key), evidence_id = newId("ev");
  const seq = await new Tx(x).claim(s, a.version)
    .run("INSERT INTO evidence_versions (workspace_id, id, system_id, evidence_key, version, title, body, statement_date, source, filed_by, filed_at, supersedes_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      x.ws, evidence_id, s.id, key, next.version, a.title, a.body, a.statement_date, "document supplied by the owner", x.who.id, x.now, next.supersedes_id)
    .entry({ system_id: s.id, title: `Evidence filed: ${a.title} (${a.statement_date ? `dated ${fmtDate(a.statement_date)}` : "undated"})${next.supersedes_id ? `, replacing version ${next.version - 1}` : ""}`,
      origin: "human", policy_version: pv.version, evidence_id })
    .audit("evidence.document", evidence_id, { system_id: s.id, supersedes: next.supersedes_id })
    .commit(s);
  return { seq, evidence_id };
}

/* ---------- incidents: anyone accountable can file one; only a reviewer closes the finding ---------- */

export async function fileIncident(x: Ctx, systemId: string, a: { version: number; what: string; discovered_date: string; follow_up: string; follow_up_owner: string; due_date: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "incident", { owner_id: s.owner_id });
  const day = today(x);
  if (!isDate(a.discovered_date) || a.discovered_date > day) throw new Fail(422, "bad_date", "The discovery date must be a real date that is not in the future.");
  if (!isDate(a.due_date) || a.due_date < day) throw new Fail(422, "bad_date", "The follow-up needs a real due date, today or later (clause INC-02).");
  const { pv, has } = await policyNow(x);
  if (!has(INCIDENT_CLAUSE)) throw new Fail(422, "unknown_clause", `Policy v${pv.version} has no incident clause to file against.`);
  const state = await stateOf(x, s);
  if (state.open.includes(INCIDENT_CLAUSE)) throw new Fail(422, "incident_open", "An incident is already open on this record. A reviewer closes it before another is filed.");
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Incident logged: ${a.what}`, origin: "human", policy_version: pv.version, status: "Incident open", opens: [INCIDENT_CLAUSE], evidence: ["INC-02"].filter(has) })
    .run(`INSERT INTO incidents (workspace_id, id, system_id, opened_seq, what, discovered_date, follow_up, follow_up_owner, due_date, filed_by) VALUES (?,?,?,${LAST_SEQ},?,?,?,?,?,?)`,
      x.ws, newId("inc"), s.id, x.ws, a.what, a.discovered_date, a.follow_up, a.follow_up_owner, a.due_date, x.who.id)
    .audit("incident.file", s.id, { due_date: a.due_date })
    .commit(s);
  return { seq };
}

export async function closeFinding(x: Ctx, systemId: string, a: { version: number; clause_id: string; note: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "close", { owner_id: s.owner_id });
  const state = await stateOf(x, s);
  if (!state.open.includes(a.clause_id)) throw new Fail(422, "not_open", `${a.clause_id} is not an open finding on this record.`);
  const { pv, title } = await policyNow(x);
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Finding closed: ${a.clause_id} ${title(a.clause_id)}. ${a.note}`, origin: "human", policy_version: pv.version, closes: [a.clause_id], status: statusAfterClose(state, a.clause_id) })
    .audit("finding.close", s.id, { clause_id: a.clause_id })
    .commit(s);
  return { seq };
}

/* ---------- exceptions: the owner asks, a reviewer's decision grants ---------- */

export async function requestException(x: Ctx, systemId: string, a: { version: number; clause_id: string; reason: string; scope: string; lapses_date: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "exception", { owner_id: s.owner_id });
  if (!isDate(a.lapses_date) || a.lapses_date <= today(x)) throw new Fail(422, "bad_date", "An exception must lapse on a real date after today (clause EXC-01).");
  const state = await stateOf(x, s);
  if (!state.open.includes(a.clause_id) || state.answered.includes(a.clause_id)) throw new Fail(422, "not_open", `An exception needs an open finding with no evidence; ${a.clause_id} is not one on this record.`);
  const { pv } = await policyNow(x);
  const id = newId("exr");
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Exception requested: ${a.clause_id} until ${fmtDate(a.lapses_date)}`, origin: "human", policy_version: pv.version, status: "Exception requested" })
    .run(`INSERT INTO exception_requests (workspace_id, id, system_id, clause_id, reason, scope, lapses_date, requested_by, requested_seq) VALUES (?,?,?,?,?,?,?,?,${LAST_SEQ})`,
      x.ws, id, s.id, a.clause_id, a.reason, a.scope, a.lapses_date, x.who.id, x.ws)
    .audit("exception.request", id, { system_id: s.id, clause_id: a.clause_id, lapses_date: a.lapses_date })
    .commit(s);
  return { seq, request_id: id };
}

const refusalsOf = (x: Ctx, systemId: string) => x.db.all<ExceptionRefusal>("SELECT request_id, system_id, refused_by, refused_seq, reason FROM exception_refusals WHERE workspace_id = ? AND system_id = ?", x.ws, systemId);

// A reviewer says no. The request and the refusal both stay in the history; the finding stays open.
export async function refuseException(x: Ctx, systemId: string, a: { version: number; request_id: string; reason: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "approve", { owner_id: s.owner_id });
  const requests = await x.db.all<ExceptionRequest>("SELECT id, system_id, clause_id, reason, scope, lapses_date, requested_by, requested_seq FROM exception_requests WHERE workspace_id = ? AND system_id = ?", x.ws, s.id);
  const decisions = await x.db.all<Decision>(`SELECT ${DECISION_COLS.join(", ")} FROM decisions WHERE workspace_id = ? AND system_id = ?`, x.ws, s.id);
  const r = pendingRequest(requests, decisions, s.id, Infinity, await refusalsOf(x, s.id));
  if (!r || r.id !== a.request_id) throw new Fail(422, "no_request", "That exception request is not waiting for a decision on this record.");
  const state = await stateOf(x, s), { pv } = await policyNow(x);
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Exception refused: ${r.clause_id}. ${a.reason}`, origin: "human", policy_version: pv.version, status: statusAfterFiling(state.open, state.answered) })
    .run(`INSERT INTO exception_refusals (workspace_id, request_id, system_id, refused_by, refused_seq, reason) VALUES (?,?,?,?,${LAST_SEQ},?)`, x.ws, r.id, s.id, x.who.id, x.ws, a.reason)
    .audit("exception.refuse", r.id, { system_id: s.id, clause_id: r.clause_id })
    .commit(s);
  return { seq };
}

/* ---------- workspace settings ---------- */

// The zone decides which calendar day a new entry, a decision and "today" fall on. Days already recorded do not move.
export async function setTimeZone(x: Ctx, timeZone: string) {
  allow(x, "settings");
  if (!isTimeZone(timeZone)) throw new Fail(422, "bad_time_zone", "That is not a time zone this server knows. Use an IANA name such as Europe/London.");
  await new Tx(x).run("UPDATE workspaces SET time_zone = ? WHERE id = ?", timeZone, x.ws).audit("workspace.time_zone", x.ws, { from: x.tz, to: timeZone }).commit();
  return { time_zone: timeZone, today: localParts(x.now, timeZone).date };
}

/* ---------- decisions: only a reviewer, never the owner or the filer, never the model ---------- */

export async function approve(x: Ctx, systemId: string, a: { version: number; exception?: { clause_id: string; reason: string; lapses_date: string }; exception_request_id?: string }) {
  const s = await systemOf(x, systemId, a.version);
  const entries = await entriesOf(x, s.id), state = stateAt(entries, Infinity, s.id)!;
  const decisions = await x.db.all<Decision>(`SELECT ${DECISION_COLS.join(", ")} FROM decisions WHERE workspace_id = ? AND system_id = ?`, x.ws, s.id);
  const prior = decisionsAt(decisions, s.id, Infinity).current;
  // Everyone who filed evidence since the last decision is barred from deciding on it (clause REV-02).
  const filed_by = entries.filter((e) => e.seq > (prior?.entry_seq ?? 0) && e.evidence_id && e.actor_id).map((e) => e.actor_id!);
  allow(x, "approve", { owner_id: s.owner_id, filed_by });
  const { pv, has } = await policyNow(x);
  const day = today(x);
  let exc: { clause_id: string; reason: string; lapses_date: string } | null = a.exception ?? null, scope = state.fields.scope[0] ?? "Not stated";
  if (a.exception_request_id) {
    const requests = await x.db.all<ExceptionRequest>("SELECT id, system_id, clause_id, reason, scope, lapses_date, requested_by, requested_seq FROM exception_requests WHERE workspace_id = ? AND system_id = ?", x.ws, s.id);
    const r = pendingRequest(requests, decisions, s.id, Infinity, await refusalsOf(x, s.id));
    if (!r || r.id !== a.exception_request_id) throw new Fail(422, "no_request", "That exception request is not waiting for a decision on this record.");
    exc = { clause_id: r.clause_id, reason: r.reason, lapses_date: r.lapses_date }; scope = r.scope;
  }
  if (exc) {
    if (!has(exc.clause_id)) throw new Fail(422, "unknown_clause", `Clause ${exc.clause_id} does not exist in policy v${pv.version}.`);
    if (!isDate(exc.lapses_date) || exc.lapses_date <= day) throw new Fail(422, "bad_date", "An exception must lapse on a real date after today (clause EXC-01).");
  }
  const block = approvalBlock(state, exc?.clause_id ?? null);
  if (block) throw new Fail(422, "not_approvable", block);
  const owner = await x.db.first<{ display_name: string }>("SELECT display_name FROM members WHERE workspace_id = ? AND id = ?", x.ws, s.owner_id);
  const id = newId("dec"), due = reviewDue(day), kind = exc ? "Approved with exception" : "Approved";
  // The decision keeps the version in effect on the day it was made. No later policy change touches this row (see the trigger in 0002).
  // Entry, decision and audit event go in one batch: all three are written or none is.
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Approved under policy v${pv.version}${exc ? ` with one exception (${exc.clause_id} until ${fmtDate(exc.lapses_date)})` : ""}`, origin: "human", policy_version: pv.version, status: "Approved",
      changes: { due: [fmtDate(due), "known"] }, evidence: ["REV-01", "REV-02", ...(exc ? ["EXC-01"] : [])].filter(has), closes: state.open.filter((c) => c !== exc?.clause_id), decision_id: id })
    .run(`INSERT INTO decisions (workspace_id, ${DECISION_COLS.join(", ")}) VALUES (?,?,?,${LAST_SEQ},?,?,?,?,?,?,?,?,?,?,?,?,?)`, x.ws, id, s.id, x.ws, kind, x.who.id, owner?.display_name ?? "Not recorded",
      scope, pv.version, pv.effective_date, day, localParts(x.now, x.tz).time, due, exc?.clause_id ?? null, exc?.reason ?? null, exc?.lapses_date ?? null, prior?.id ?? null)
    .audit("decision.approve", id, { system_id: s.id, policy_version: pv.version, supersedes: prior?.id ?? null, exception: exc?.clause_id ?? null })
    .commit(s);
  return { seq, decision_id: id };
}

// Reopening adds an entry. The earlier decision stays exactly as it was recorded.
export async function reopen(x: Ctx, systemId: string, a: { version: number; reason: string }) {
  const s = await systemOf(x, systemId, a.version);
  allow(x, "reopen", { owner_id: s.owner_id });
  const state = await stateOf(x, s);
  if (!state.decisions.length) throw new Fail(422, "no_decision", "There is no decision on this record to reopen.");
  if (state.status === "Reopened") throw new Fail(422, "already_reopened", "This review is already reopened.");
  const { pv } = await policyNow(x);
  const seq = await new Tx(x).claim(s, a.version)
    .entry({ system_id: s.id, title: `Review reopened: ${a.reason}`, origin: "human", policy_version: pv.version, status: "Reopened" })
    .audit("review.reopen", s.id).commit(s);
  return { seq };
}

/* ---------- policy: a new version takes effect today and triggers re-evaluation by rule ---------- */

const isSolo = async (x: Ctx) => !(await x.db.first("SELECT 1 AS x FROM members WHERE workspace_id = ? AND role = 'reviewer' LIMIT 1", x.ws));

// A customer's own policy, typed or pasted. Saved as the draft for the next version; putting it into effect is a separate act.
export const MAX_CLAUSES = 40;
export type DraftClause = { clause_id: string; title: string; text: string; field: FieldKey | null; requires_dated: boolean; max_age_months: number | null };
export async function savePolicyDraft(x: Ctx, clauses: DraftClause[]) {
  allow(x, "policy", { solo: await isSolo(x) });
  const ids = clauses.map((c) => c.clause_id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new Fail(422, "duplicate_clause", `Clause ID ${twice} is used twice. Each clause needs its own ID.`);
  for (const f of ["vendor", "purpose", "data", "scope", "retention"] as const) if (clauses.filter((c) => c.field === f).length > 1) throw new Fail(422, "duplicate_field", `More than one clause is marked as answered by "${f}". Mark one.`);
  const versions = await x.db.all<PolicyVersion>("SELECT version, status, effective_date, put_in_effect_by FROM policy_versions WHERE workspace_id = ? ORDER BY version", x.ws);
  const version = Math.max(0, ...versions.filter((v) => v.status === "in_effect").map((v) => v.version)) + 1;
  const tx = new Tx(x)
    .run("DELETE FROM policy_clauses WHERE workspace_id = ?1 AND policy_version IN (SELECT version FROM policy_versions WHERE workspace_id = ?1 AND status = 'draft')", x.ws)
    .run("DELETE FROM policy_versions WHERE workspace_id = ? AND status = 'draft'", x.ws)
    .run("INSERT INTO policy_versions (workspace_id, version, status) VALUES (?, ?, 'draft')", x.ws, version);
  clauses.forEach((c, i) => tx.run("INSERT INTO policy_clauses (workspace_id, policy_version, clause_id, position, title, text, max_age_months, field, requires_dated) VALUES (?,?,?,?,?,?,?,?,?)",
    x.ws, version, c.clause_id, i, c.title, c.text, c.max_age_months, c.field, c.requires_dated ? 1 : 0));
  await tx.audit("policy.draft", `v${version}`, { clauses: clauses.length }).commit();
  return { version, clauses: clauses.length };
}

export async function putPolicyInEffect(x: Ctx, version: number) {
  allow(x, "policy", { solo: await isSolo(x) });
  const day = today(x);
  const versions = await x.db.all<PolicyVersion>("SELECT version, status, effective_date, put_in_effect_by FROM policy_versions WHERE workspace_id = ? ORDER BY version", x.ws);
  const target = versions.find((v) => v.version === version);
  if (!target) throw new Fail(404, "not_found", "No such policy version in this workspace.");
  const current = effectiveVersion(versions, day);
  const already = new Fail(409, "already_in_effect", `Policy v${version} is already in effect.`);
  if (target.status !== "draft") throw already;
  if (current && version !== current.version + 1) throw new Fail(422, "out_of_order", `Policy v${current.version + 1} must take effect before v${version}.`);
  const bad = effectiveDateProblem(versions, day, day);
  if (bad) throw new Fail(422, "bad_date", bad);
  const clausesOf = (v: number) => x.db.all<Clause>("SELECT policy_version, clause_id, position, title, text, max_age_months, field, requires_dated FROM policy_clauses WHERE workspace_id = ? AND policy_version = ? ORDER BY position", x.ws, v);
  const prev = current ? await clausesOf(current.version) : [], next = await clausesOf(version);
  const entries = await entriesOf(x), systems = await x.db.all<System>("SELECT id, record_no, org_id, name, owner_id, version FROM systems WHERE workspace_id = ? ORDER BY record_no", x.ws);
  const affected = affectedByPolicy(prev, next, systems.map((s) => ({ system_id: s.id, state: stateAt(entries, Infinity, s.id)! })).filter((r) => r.state));
  const tx = new Tx(x)
    .run("INSERT INTO tx_guard (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM policy_versions WHERE workspace_id = ? AND version = ? AND status = 'draft')", x.ws, version)
    .run("UPDATE policy_versions SET status = 'in_effect', effective_date = ?, put_in_effect_by = ?, put_in_effect_at = ? WHERE workspace_id = ? AND version = ?", day, x.who.id, x.now, x.ws, version);
  // Written by rule, not by the person who issued the version: actor is null and the byline reads "Policy rule".
  // These are new entries. No existing entry or decision is updated, so nothing is backdated.
  for (const a of affected) tx
    .run("UPDATE systems SET version = version + 1 WHERE workspace_id = ? AND id = ?", x.ws, a.system_id)
    .entry({ system_id: a.system_id, title: `Marked for re-evaluation: policy v${version} rewords ${a.clauses.join(" and ")}`, origin: "rule", policy_version: version, status: RE_EVALUATION });
  tx.audit("policy.in_effect", `v${version}`, { effective_date: day, reworded: reworded(prev, next), added: added(prev, next), re_evaluated: affected.map((a) => a.system_id) });
  try { await tx.commit(); } catch (e) { if (/stale_version/.test(e instanceof Error ? e.message : "")) throw already; throw e; }
  return { version, effective_date: day, affected };
}

/* ---------- redacted packet: an immutable snapshot of one record as of one entry ---------- */

export type Snapshot = NonNullable<Awaited<ReturnType<typeof buildSnapshot>>>;

export async function buildSnapshot(x: Ctx, systemId: string, asOfSeq: number, sample: boolean) {
  const w = await loadWorkspace(x.db, x.ws);
  const partner = (await x.db.first<{ name: string }>("SELECT name FROM workspaces WHERE id = ?", x.ws))?.name ?? PARTNER;
  const sys = w.systems.find((s) => s.id === systemId), at = w.entries.find((e) => e.seq === asOfSeq && e.system_id === systemId);
  if (!sys || !at) return null;
  const state = stateAt(w.entries, asOfSeq, systemId)!;
  const member = (id: string | null) => w.members.find((m) => m.id === id);
  const pv = w.policy_versions.find((v) => v.version === at.policy_version)!;
  const clauses = w.clauses.filter((c) => c.policy_version === at.policy_version);
  const lookup = { entryVersion: (seq: number) => w.entries.find((e) => e.seq === seq)?.policy_version,
    clauseText: (v: number, id: string) => w.clauses.find((c) => c.policy_version === v && c.clause_id === id)?.text,
    statementDate: (id: string | null) => w.evidence.find((e) => e.id === id)?.statement_date ?? null };
  const { current, superseded } = decisionsAt(w.decisions, systemId, asOfSeq);
  const mine = w.entries.filter((e) => e.system_id === systemId && e.seq <= asOfSeq);
  const mark = (e: Entry) => (e.origin === "rule" ? "Policy rule" : e.origin === "ai_accepted" ? `AI-suggested, accepted by ${member(e.actor_id)?.display_name}` : "Human");
  const decision = (d: Decision) => ({ id: d.id, kind: d.kind, decided_date: d.decided_date, decided_time: d.decided_time, approved_by: member(d.decided_by)?.display_name ?? "Not recorded", approver_role: "reviewer",
    owner: d.owner_name, scope: d.scope, policy_version: d.policy_version, policy_effective_date: d.policy_effective_date, review_due_date: d.review_due_date,
    exception: d.exception_clause ? { clause_id: d.exception_clause, reason: d.exception_reason, lapses_date: d.exception_lapses_date } : null, supersedes: d.supersedes_id, stands: d.id === current?.id });
  const snap = {
    product: "Proofline", kind: "Redacted review packet", sample, note: sample ? `Sample data, all names fictional. AI-suggested entries are a ${RECORDED_LABEL.toLowerCase()}.` : null,
    created_at: x.now, time_zone: x.tz, created_local: localParts(x.now, x.tz), created_by: { name: x.who.display_name, role: x.who.role },
    redaction: { rules: ["Personal names of everyone who is not a reviewer are replaced with [name redacted].", "Any line that carries an email address or a phone number is replaced with [contact details redacted]."] },
    partner, organization: w.organizations.find((o) => o.id === sys.org_id)?.name ?? "", system: { record_no: sys.record_no, name: sys.name },
    as_of: { seq: at.seq, date: at.entry_date, time: at.entry_time, title: at.title, policy_version: pv.version, policy_effective_date: pv.effective_date, is_latest: !w.entries.some((e) => e.system_id === systemId && e.seq > asOfSeq) },
    status: state.status,
    fields: FIELDS.map(([key, label]) => ({ key, label, value: state.fields[key][0], basis: state.fields[key][1] })),
    decisions: [...superseded, ...(current ? [current] : [])].map(decision),
    open_findings: state.open.map((id) => {
      const inc = id === INCIDENT_CLAUSE ? w.incidents.filter((i) => i.system_id === systemId && i.opened_seq <= asOfSeq).at(-1) : undefined;
      const f = inc ? { missing: `${inc.what}. Discovered ${fmtDate(inc.discovered_date)}. Follow-up: ${inc.follow_up}, owner ${inc.follow_up_owner}, due ${fmtDate(inc.due_date)}.`, review_question: null, excerpt: null, excerpt_status: "none" }
        : w.findings.filter((f) => f.system_id === systemId && f.clause_id === id && f.opened_seq <= asOfSeq).at(-1);
      return { clause_id: id, clause_title: clauses.find((c) => c.clause_id === id)?.title ?? "", answered: state.answered.includes(id), missing: f?.missing ?? null, review_question: f?.review_question ?? null,
        excerpt: f?.excerpt ?? null, excerpt_status: f?.excerpt_status ?? "none" };
    }),
    evidence: Object.entries(state.ev).sort((a, b) => a[1].seq - b[1].seq).map(([id, ref]) => {
      const c = clauses.find((c) => c.clause_id === id), e = w.entries.find((e) => e.seq === ref.seq)!, doc = w.evidence.find((v) => v.id === ref.evidence_id);
      return { clause_id: id, clause_title: c?.title ?? "", entry: e.seq, entry_title: e.title, entry_date: e.entry_date, ...(c ? evidenceFlags(c, ref, at.entry_date, lookup) : { reeval: false, stale: false, undated: false }),
        document_id: doc?.id ?? null };
    }),
    // Each stored document appears once, however many clauses it evidences.
    documents: w.evidence.filter((v) => Object.values(state.ev).some((r) => r.evidence_id === v.id)).map((v) => ({ id: v.id, title: v.title, version: v.version, statement_date: v.statement_date, source: v.source, body: v.body })),
    policy: { version: pv.version, effective_date: pv.effective_date, clauses: clauses.map((c) => ({ clause_id: c.clause_id, title: c.title, text: c.text, evidenced: !!state.ev[c.clause_id] })) },
    history: mine.map((e) => ({ entry: e.seq, date: e.entry_date, time: e.entry_time, title: e.title, by: e.origin === "rule" ? "Policy rule" : member(e.actor_id)?.display_name ?? "Not recorded",
      role: e.origin === "rule" ? null : member(e.actor_id)?.role ?? null, mark: mark(e), ai_source: e.ai_source, policy_version: e.policy_version, status: e.status })),
  };
  // Redaction is the last step and walks every string, so a new field cannot skip it.
  return redactDeep(snap, namesToRedact(w.members));
}

export async function createExport(x: Ctx, a: { key: string; system_id: string; as_of_seq: number }, sample: boolean) {
  const had = await x.db.first<{ id: string; created_at: string }>("SELECT id, created_at FROM exports WHERE workspace_id = ? AND id = ?", x.ws, a.key);
  if (had) return { ...had, reused: true };
  const s = await systemOf(x, a.system_id);
  allow(x, "export", { owner_id: s.owner_id });
  const snap = await buildSnapshot(x, a.system_id, a.as_of_seq, sample);
  if (!snap) throw new Fail(404, "not_found", "That entry does not belong to this record.");
  const text = JSON.stringify(snap, null, 2);
  await new Tx(x).run("INSERT INTO exports (workspace_id, id, system_id, as_of_seq, created_by, created_at, snapshot) VALUES (?,?,?,?,?,?,?)", x.ws, a.key, a.system_id, a.as_of_seq, x.who.id, x.now, text)
    .audit("export.create", a.key, { system_id: a.system_id, as_of_seq: a.as_of_seq, sha256: await sha256Hex(text) }).commit();
  return { id: a.key, created_at: x.now, reused: false };
}
