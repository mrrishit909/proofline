// Deterministic rules: dates, policy version resolution, permissions, the as-of fold, supersession,
// re-evaluation, staleness and redaction. Pure functions with no I/O, shared by the Worker and the
// frontend so a disabled control prints the same reason the server would answer with. No model
// output decides anything in this file.

export type Basis = "known" | "inferred" | "unknown";
export type Role = "owner" | "reviewer" | "reader";
export const FIELDS = [["system", "System"], ["vendor", "Vendor"], ["purpose", "Purpose"], ["owner", "Owner"], ["contact", "Owner contact"],
  ["data", "Data categories"], ["scope", "Scope"], ["retention", "Retention period"], ["due", "Review due"]] as const;
export type FieldKey = (typeof FIELDS)[number][0];
export type Change = [string | null, Basis];           // a null value is always "unknown"

export type Member = { id: string; display_name: string; role: Role; org_id: string | null; title: string | null };
export type System = { id: string; record_no: string; org_id: string; name: string; owner_id: string; version: number };
export type PolicyVersion = { version: number; status: "draft" | "in_effect"; effective_date: string | null; put_in_effect_by: string | null };
export type Clause = { policy_version: number; clause_id: string; position: number; title: string; text: string; max_age_months: number | null };
export type EvidenceVersion = { id: string; system_id: string; evidence_key: string; version: number; title: string; body: string; statement_date: string | null;
  source: string | null; filed_by: string; supersedes_id: string | null };
export type Decision = { id: string; system_id: string; entry_seq: number; kind: "Approved" | "Approved with exception"; decided_by: string; owner_name: string; scope: string;
  policy_version: number; policy_effective_date: string; decided_date: string; decided_time: string | null; review_due_date: string;
  exception_clause: string | null; exception_reason: string | null; exception_lapses_date: string | null; supersedes_id: string | null };
export type Entry = { seq: number; system_id: string; entry_date: string; entry_time: string | null; title: string; actor_id: string | null;
  origin: "human" | "ai_accepted" | "rule"; ai_source: string | null; policy_version: number; status: string | null;
  changes: Partial<Record<FieldKey, Change>> | null; evidence: string[]; opens: string[]; answers: string[]; closes: string[];
  evidence_id: string | null; decision_id: string | null; run_id: string | null };

/* ---------- dates: date-only ISO strings, compared as text, never through a time zone ---------- */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}
export const monthOf = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

// Same day of the month n months on; a day that does not exist there becomes that month's last day.
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = m - 1 + n, yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${pad(mm + 1)}-${pad(Math.min(d, last))}`;
}

// Clause REV-01: reviewed at least every 12 months.
export const REVIEW_INTERVAL_MONTHS = 12;
export const reviewDue = (decisionDate: string) => addMonths(decisionDate, REVIEW_INTERVAL_MONTHS);

// The policy version in effect on a date: the latest version whose effective date is on or before it. Drafts never apply.
export function effectiveVersion(versions: PolicyVersion[], date: string): PolicyVersion | null {
  let best: PolicyVersion | null = null;
  for (const v of versions) {
    if (v.status !== "in_effect" || !v.effective_date || v.effective_date > date) continue;
    if (!best || v.effective_date > best.effective_date! || (v.effective_date === best.effective_date && v.version > best.version)) best = v;
  }
  return best;
}

// A new version takes effect on the day it is issued or later, and never before the version it replaces.
export function effectiveDateProblem(versions: PolicyVersion[], date: string, today: string): string {
  if (!isDate(date)) return "The effective date is not a valid date.";
  if (date < today) return "A policy version cannot take effect in the past. Earlier entries keep the version they were made under.";
  const latest = versions.filter((v) => v.status === "in_effect").map((v) => v.effective_date!).sort().pop();
  return latest && date < latest ? "A policy version cannot take effect before the version it replaces." : "";
}

// Evidence is stale when the date on the document is more than maxAgeMonths before the day it is read against.
export function isStale(statementDate: string | null, asOf: string, maxAgeMonths: number | null): boolean {
  return !!statementDate && maxAgeMonths != null && addMonths(statementDate, maxAgeMonths) < asOf;
}

/* ---------- permissions: '' means allowed, anything else is the reason shown to the user ---------- */

export type Action = "register" | "propose" | "file" | "approve" | "reopen" | "policy" | "export";
export type Actor = { id: string; display_name: string; role: Role };
export function cannot(action: Action, who: Actor, ctx: { owner_id?: string; filed_by?: string[] } = {}): string {
  const owns = who.role === "owner" && (ctx.owner_id === undefined || ctx.owner_id === who.id);
  const notYours = `${who.display_name} does not own this record.`;
  switch (action) {
    case "approve":
      if (who.role === "reader") return "Readers can view records and their history but cannot approve. Only a reviewer can record a decision.";
      if (who.role === "owner") return "Owners cannot approve their own system (clause REV-02). Switch to Reviewer to record a decision.";
      if (ctx.owner_id === who.id || ctx.filed_by?.includes(who.id)) return "The reviewer cannot be the person who owns the system or filed its evidence (clause REV-02).";
      return "";
    case "file":
    case "propose":
      if (owns) return "";
      if (who.role === "reviewer") return "Evidence is filed by the record owner, so a reviewer never approves their own filing (clause REV-02). Switch to Owner to add it.";
      return who.role === "reader" ? "Readers cannot change a record. The owner files evidence." : `${notYours} Its owner files evidence.`;
    case "register":
      if (who.role === "owner") return "";
      return who.role === "reader" ? "Readers cannot change a workspace. A client's owner registers its systems." : "Systems are registered by the client's owner. Switch to Owner to register one.";
    case "policy":
      return who.role === "reviewer" ? "" : `Policy versions are issued by the reviewing partner. ${who.role === "reader" ? "Readers" : "Owners"} cannot put one into effect.`;
    case "reopen":
      if (who.role === "reviewer" || owns) return "";
      return who.role === "reader" ? "Readers cannot reopen a review." : `${notYours} Its owner or a reviewer can reopen the review.`;
    case "export":
      if (who.role === "reviewer" || owns) return "";
      return who.role === "reader" ? "Readers can open packets that already exist but cannot create one." : `${notYours} Its owner or a reviewer can export it.`;
  }
}

/* ---------- the record as it stood after an entry: a fold over the append-only history ---------- */

export type EvRef = { seq: number; evidence_id: string | null };
export type SystemState = { fields: Record<FieldKey, Change>; ev: Record<string, EvRef>; open: string[]; answered: string[];
  decisions: string[]; status: string; first: number; last: number; reeval: number | null };

export function stateAt(entries: Entry[], seq: number, systemId: string): SystemState | null {
  const s: SystemState = { fields: Object.fromEntries(FIELDS.map(([k]) => [k, [null, "unknown"]])) as Record<FieldKey, Change>,
    ev: {}, open: [], answered: [], decisions: [], status: "", first: -1, last: -1, reeval: null };
  for (const e of entries) {
    if (e.seq > seq || e.system_id !== systemId) continue;
    for (const [k, v] of Object.entries(e.changes ?? {}) as [FieldKey, Change][]) s.fields[k] = v[0] == null ? [null, "unknown"] : v;
    for (const c of e.evidence) s.ev[c] = { seq: e.seq, evidence_id: e.evidence_id };
    for (const c of e.opens) if (!s.open.includes(c)) s.open.push(c);
    for (const c of e.answers) if (s.open.includes(c) && !s.answered.includes(c)) s.answered.push(c);
    for (const c of e.closes) { s.open = s.open.filter((x) => x !== c); s.answered = s.answered.filter((x) => x !== c); }
    if (e.status) s.status = e.status;
    if (e.decision_id) { s.decisions.push(e.decision_id); s.reeval = null; }
    if (e.origin === "rule" && e.status === RE_EVALUATION) s.reeval = e.seq;
    if (s.first < 0) s.first = e.seq;
    s.last = e.seq;
  }
  return s.last < 0 ? null : s;
}
export const RE_EVALUATION = "Re-evaluation due";

// After the owner files evidence: ready for a reviewer only when every open finding has an answer on file.
export const statusAfterFiling = (open: string[], answered: string[]) => (open.every((c) => answered.includes(c)) ? "Awaiting review" : "Finding open");

// Why a record cannot be approved right now ('' when it can). An exception may cover one unanswered finding.
export function approvalBlock(s: SystemState, exceptionClause: string | null = null): string {
  const unanswered = s.open.filter((c) => !s.answered.includes(c) && c !== exceptionClause);
  if (unanswered.length) return `Not ready for review: ${unanswered.join(", ")} ${unanswered.length > 1 ? "have" : "has"} no evidence on file.`;
  if (exceptionClause && !s.open.includes(exceptionClause)) return `An exception needs an open finding to cover; ${exceptionClause} is not open on this record.`;
  if (s.status !== "Awaiting review" && !exceptionClause) return `Nothing is waiting for review on this record (status: ${s.status}).`;
  return "";
}

/* ---------- supersession: the newer row points at the older one, which is never edited ---------- */

// The decision that stands as of an entry, plus the earlier ones it replaced (kept, oldest first).
export function decisionsAt(decisions: Decision[], systemId: string, seq: number): { current: Decision | null; superseded: Decision[] } {
  const mine = decisions.filter((d) => d.system_id === systemId && d.entry_seq <= seq).sort((a, b) => a.entry_seq - b.entry_seq);
  return { current: mine.at(-1) ?? null, superseded: mine.slice(0, -1) };
}

// Version number and predecessor for a new evidence version of the same kind on the same system.
export function nextEvidenceVersion(existing: EvidenceVersion[], systemId: string, key: string): { version: number; supersedes_id: string | null } {
  const prev = existing.filter((e) => e.system_id === systemId && e.evidence_key === key).sort((a, b) => a.version - b.version).at(-1);
  return { version: (prev?.version ?? 0) + 1, supersedes_id: prev?.id ?? null };
}

/* ---------- policy change: what was reworded, which records it touches ---------- */

export function reworded(prev: Clause[], next: Clause[]): string[] {
  const was = new Map(prev.map((c) => [c.clause_id, c.text]));
  return next.filter((c) => was.has(c.clause_id) && was.get(c.clause_id) !== c.text).map((c) => c.clause_id);
}
export const added = (prev: Clause[], next: Clause[]) => next.filter((c) => !prev.some((p) => p.clause_id === c.clause_id)).map((c) => c.clause_id);

// A record is re-evaluated when it holds a decision and has evidence against a clause the new version rewords.
export function affectedByPolicy(prev: Clause[], next: Clause[], states: { system_id: string; state: SystemState }[]): { system_id: string; clauses: string[] }[] {
  const ids = reworded(prev, next);
  return states.map(({ system_id, state }) => ({ system_id, clauses: state.decisions.length ? ids.filter((c) => state.ev[c]) : [] })).filter((a) => a.clauses.length);
}

// How one piece of evidence reads against a clause in the version being viewed.
// reeval: it was accepted when the clause had different wording. stale: the document is older than the clause allows.
export type Lookup = { entryVersion: (seq: number) => number | undefined; clauseText: (version: number, id: string) => string | undefined; statementDate: (evidenceId: string | null) => string | null };
export function evidenceFlags(c: Clause, ev: EvRef, asOf: string, l: Lookup): { reeval: boolean; stale: boolean } {
  const then = l.clauseText(l.entryVersion(ev.seq) ?? c.policy_version, c.clause_id);
  return { reeval: then !== undefined && then !== c.text, stale: isStale(l.statementDate(ev.evidence_id), asOf, c.max_age_months) };
}

// Evidence completeness for one clause across records: counts, never a percentage or a score.
export function clauseStat(c: Clause, rows: { name: string; state: SystemState }[], asOf: string, l: Lookup) {
  const out = { have: 0, total: rows.length, reeval: 0, stale: 0, missing: [] as string[] };
  for (const { name, state } of rows) {
    const ev = state.ev[c.clause_id];
    if (!ev) { out.missing.push(name); continue; }
    const f = evidenceFlags(c, ev, asOf, l);
    if (f.stale) out.stale++;
    if (f.reeval) out.reeval++; else out.have++;
  }
  return out;
}

/* ---------- redaction for exported packets ---------- */

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /\+\d[\d ().-]{6,}\d|\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/;
export const NAME_REDACTED = "[name redacted]";
export const CONTACT_REDACTED = "[contact details redacted]";

// Rule 1: a line that carries an email address or a phone number is replaced whole, so the name beside it goes too.
// Rule 2: every listed personal name is replaced wherever it appears.
// Ceiling: a person named in free text who is not on the list, on a line with no contact detail, is not caught.
export function redactText(s: string, names: string[]): string {
  let out = s.split("\n").map((line) => (EMAIL.test(line) || PHONE.test(line) ? CONTACT_REDACTED : line)).join("\n");
  for (const n of [...names].sort((a, b) => b.length - a.length)) if (n) out = out.split(n).join(NAME_REDACTED);
  return out;
}
export function redactDeep<T>(v: T, names: string[]): T {
  if (typeof v === "string") return redactText(v, names) as T;
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, names)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, names)])) as T;
  return v;
}
// Reviewers stay named: an approval has to say who made it. Everyone else is redacted, with and without an honorific.
export function namesToRedact(members: { display_name: string; role: Role }[]): string[] {
  return members.filter((m) => m.role !== "reviewer").flatMap((m) => [m.display_name, m.display_name.replace(/^(Dr|Mr|Mrs|Ms|Mx|Prof)\.? /, "")]);
}
