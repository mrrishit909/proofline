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
// field: the inventory field this clause is answered by, if any. requires_dated: the clause asks for a dated statement. Both are policy data.
export type Clause = { policy_version: number; clause_id: string; position: number; title: string; text: string; max_age_months: number | null; field: FieldKey | null; requires_dated: number };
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

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);

// An instant is stored in UTC. The calendar day and wall time it falls on are read in the workspace's stated time zone,
// so an entry made at 22:00 in New York is dated that day, not the next one.
export function localParts(instant: string | Date, timeZone: string): { date: string; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export function isTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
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

// Whether a document is current enough for a clause that sets an age limit. An undated document is never called
// current: its date is unknown, so it cannot be confirmed and cannot satisfy a clause that requires currency.
export type Currency = "not_required" | "current" | "stale" | "undated";
export function currency(statementDate: string | null, asOf: string, maxAgeMonths: number | null): Currency {
  if (maxAgeMonths == null) return "not_required";
  if (!statementDate) return "undated";
  return isStale(statementDate, asOf, maxAgeMonths) ? "stale" : "current";
}
export const UNDATED_WORDS = "Date unknown, cannot confirm it is current";

// How a clause reads against the evidence. Shown in words, never as a bare status or a score.
export type Assessment = "satisfied" | "gap" | "missing_evidence" | "stale_evidence" | "contradiction";
export const ASSESSMENT_WORDS: Record<Assessment, string> = {
  satisfied: "Satisfied by the evidence",
  gap: "Policy gap: the evidence addresses this and falls short",
  missing_evidence: "Missing evidence: nothing on file addresses this",
  stale_evidence: "Stale evidence: the document is older than the clause allows",
  contradiction: "Contradiction: statements in the evidence disagree",
};

/* ---------- permissions: '' means allowed, anything else is the reason shown to the user ---------- */

export type Action = "register" | "propose" | "file" | "approve" | "close" | "reopen" | "incident" | "exception" | "policy" | "settings" | "export";
export type Actor = { id: string; display_name: string; role: Role };
// solo: the workspace has no reviewer at all (a one-person pilot). Its owner then keeps the policy; approval still needs a reviewer.
export function cannot(action: Action, who: Actor, ctx: { owner_id?: string; filed_by?: string[]; solo?: boolean } = {}): string {
  const owns = who.role === "owner" && (ctx.owner_id === undefined || ctx.owner_id === who.id);
  const notYours = `${who.display_name} does not own this record.`;
  switch (action) {
    case "approve":
      if (who.role === "reader") return "Readers can view records and their history but cannot approve. Only a reviewer can record a decision.";
      if (who.role === "owner") return "Owners cannot approve their own system (clause REV-02). Switch to Reviewer to record a decision.";
      if (ctx.owner_id === who.id || ctx.filed_by?.includes(who.id)) return "The reviewer cannot be the person who owns the system or filed its evidence (clause REV-02).";
      return "";
    case "close":
      if (who.role === "reader") return "Readers cannot close a finding. Only a reviewer can.";
      if (who.role === "owner" || ctx.owner_id === who.id) return "A finding is closed by a reviewer, not by the system's owner (clause REV-02). Switch to Reviewer to close it.";
      return "";
    case "exception":
      if (owns) return "";
      if (who.role === "reviewer") return "An exception is requested by the record's owner and granted by a reviewer. Switch to Owner to request one.";
      return who.role === "reader" ? "Readers cannot request an exception. The system's owner does." : `${notYours} Its owner requests exceptions.`;
    case "incident":
      if (who.role === "reviewer" || owns) return "";
      return who.role === "reader" ? "Readers cannot file an incident. Tell the system's owner or a reviewer." : `${notYours} Its owner or a reviewer files incidents.`;
    case "file":
    case "propose":
      if (owns) return "";
      if (who.role === "reviewer") return "Evidence is filed by the record owner, so a reviewer never approves their own filing (clause REV-02). Switch to Owner to add it.";
      return who.role === "reader" ? "Readers cannot change a record. The owner files evidence." : `${notYours} Its owner files evidence.`;
    case "register":
      if (who.role === "owner") return "";
      return who.role === "reader" ? "Readers cannot change a workspace. A client's owner registers its systems." : "Systems are registered by the client's owner. Switch to Owner to register one.";
    case "policy":
      if (who.role === "reviewer" || (who.role === "owner" && ctx.solo)) return "";
      return `Policy versions are issued by the reviewing partner. ${who.role === "reader" ? "Readers" : "Owners"} cannot put one into effect.`;
    case "settings":
      return who.role === "reviewer" ? "" : `Workspace settings are changed by the reviewing partner. ${who.role === "reader" ? "Readers" : "Owners"} can read them.`;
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

// After a reviewer closes one finding: what the record's status becomes.
export function statusAfterClose(s: SystemState, clause: string): string {
  const open = s.open.filter((c) => c !== clause);
  if (open.length) return statusAfterFiling(open, s.answered);
  return s.decisions.length ? (s.reeval != null ? RE_EVALUATION : "Approved") : "Registered";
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
// undated: the clause sets an age limit and the document's date is unknown, so it cannot be confirmed current.
export function evidenceFlags(c: Clause, ev: EvRef, asOf: string, l: Lookup): { reeval: boolean; stale: boolean; undated: boolean } {
  const then = l.clauseText(l.entryVersion(ev.seq) ?? c.policy_version, c.clause_id), cur = currency(l.statementDate(ev.evidence_id), asOf, c.max_age_months);
  return { reeval: then !== undefined && then !== c.text, stale: cur === "stale", undated: cur === "undated" };
}

// Evidence completeness for one clause across records: counts, never a percentage or a score.
export function clauseStat(c: Clause, rows: { name: string; state: SystemState }[], asOf: string, l: Lookup) {
  const out = { have: 0, total: rows.length, reeval: 0, stale: 0, undated: 0, missing: [] as string[] };
  for (const { name, state } of rows) {
    const ev = state.ev[c.clause_id];
    if (!ev) { out.missing.push(name); continue; }
    const f = evidenceFlags(c, ev, asOf, l);
    if (f.stale) out.stale++;
    if (f.undated) out.undated++;
    // Evidence that is stale, undated where a date is required, or accepted under other wording is on file but does not count.
    if (f.reeval) out.reeval++; else if (!f.stale && !f.undated) out.have++;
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

/* ---------- review inbox and client report: due dates are computed here, never typed in or guessed ---------- */

export type Incident = { id: string; system_id: string; opened_seq: number; what: string; discovered_date: string; follow_up: string; follow_up_owner: string; due_date: string; filed_by: string };
export type ExceptionRequest = { id: string; system_id: string; clause_id: string; reason: string; scope: string; lapses_date: string; requested_by: string; requested_seq: number };
export const INCIDENT_CLAUSE = "INC-01";
export const FINDING_DUE_DAYS = 30;      // an open finding is due 30 days after it was opened
export const REVIEW_QUEUE_DAYS = 10;     // filed evidence or a request waits at most 10 days for a reviewer

export type InboxKind = "review_due" | "awaiting_review" | "finding" | "incident" | "exception";
export const INBOX_KINDS: [InboxKind, string][] = [["review_due", "Reviews due"], ["awaiting_review", "Waiting for a reviewer"], ["finding", "Open findings"], ["incident", "Incident follow-ups"], ["exception", "Exceptions"]];
export type InboxItem = { key: string; kind: InboxKind; system_id: string; org_id: string; clause_id: string | null; what: string; detail: string; due: string; days: number; seq: number };

export type ExceptionRefusal = { request_id: string; system_id: string; refused_by: string; refused_seq: number; reason: string };
// A request is pending until a reviewer refuses it or any decision is recorded on the system after it.
export function pendingRequest(requests: ExceptionRequest[], decisions: Decision[], systemId: string, seq = Infinity, refusals: ExceptionRefusal[] = []): ExceptionRequest | null {
  const r = requests.filter((x) => x.system_id === systemId && x.requested_seq <= seq).sort((a, b) => a.requested_seq - b.requested_seq).at(-1);
  if (!r || refusals.some((f) => f.request_id === r.id && f.refused_seq <= seq)) return null;
  return decisions.some((d) => d.system_id === systemId && d.entry_seq > r.requested_seq && d.entry_seq <= seq) ? null : r;
}
export const dueWords = (days: number) => (days < 0 ? `Overdue by ${-days} ${days === -1 ? "day" : "days"}` : days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`);

type Book = { systems: System[]; entries: Entry[]; decisions: Decision[]; clauses: Clause[]; policy_versions: PolicyVersion[]; incidents: Incident[]; exception_requests: ExceptionRequest[]; exception_refusals?: ExceptionRefusal[] };
export function inboxItems(d: Book, today: string): InboxItem[] {
  const out: InboxItem[] = [];
  const title = (id: string) => d.clauses.findLast((c) => c.clause_id === id)?.title ?? id;
  for (const sys of d.systems) {
    const s = stateAt(d.entries, Infinity, sys.id);
    if (!s) continue;
    const mine = d.entries.filter((e) => e.system_id === sys.id);
    const add = (kind: InboxKind, clause_id: string | null, what: string, detail: string, due: string, seq: number) =>
      out.push({ key: `${sys.id}|${kind}|${clause_id ?? ""}`, kind, system_id: sys.id, org_id: sys.org_id, clause_id, what, detail, due, days: daysBetween(today, due), seq });
    const decision = decisionsAt(d.decisions, sys.id, Infinity).current, request = pendingRequest(d.exception_requests, d.decisions, sys.id, Infinity, d.exception_refusals);
    for (const c of s.open) {
      const opened = mine.findLast((e) => e.opens.includes(c))!, incident = c === INCIDENT_CLAUSE ? d.incidents.filter((i) => i.system_id === sys.id).at(-1) : undefined;
      if (incident) add("incident", c, `Incident follow-up: ${incident.follow_up}`, `${incident.what}. Follow-up owner: ${incident.follow_up_owner}.`, incident.due_date, opened.seq);
      else if (decision?.exception_clause === c && decision.exception_lapses_date) add("exception", c, `Exception lapses: ${c} ${title(c)}`, decision.exception_reason ?? "", decision.exception_lapses_date, decision.entry_seq);
      else if (request?.clause_id === c) add("exception", c, `Exception requested: ${c} ${title(c)}`, "Waiting for a reviewer to grant or refuse it.", addDays(d.entries.find((e) => e.seq === request.requested_seq)!.entry_date, REVIEW_QUEUE_DAYS), request.requested_seq);
      else if (s.answered.includes(c)) { const a = mine.findLast((e) => e.answers.includes(c))!; add("awaiting_review", c, `Evidence filed for ${c} ${title(c)}`, "Waiting for a reviewer to accept it.", addDays(a.entry_date, REVIEW_QUEUE_DAYS), a.seq); }
      else add("finding", c, `Open finding: ${c} ${title(c)}`, "No evidence on file.", addDays(opened.entry_date, FINDING_DUE_DAYS), opened.seq);
    }
    if (s.reeval != null) { const e = mine.find((x) => x.seq === s.reeval)!; add("awaiting_review", null, `Re-evaluation under policy v${e.policy_version}`, e.title, addDays(e.entry_date, FINDING_DUE_DAYS), e.seq); }
    else if (s.status === "Awaiting review" && !s.open.length) add("awaiting_review", null, "Evidence filed", "Waiting for a reviewer to decide.", addDays(mine.at(-1)!.entry_date, REVIEW_QUEUE_DAYS), s.last);
    if (decision) add("review_due", null, "Review due", `Last decision ${fmtDate(decision.decided_date)} under policy v${decision.policy_version}.`, decision.review_due_date, decision.entry_seq);
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.key < b.key ? -1 : 1));
}

// One row per client organization for the partner. Evidence is a count of clause slots, not a score.
export function clientReport(d: Book & { organizations: { id: string; name: string }[] }, today: string) {
  const current = effectiveVersion(d.policy_versions, today), clauses = d.clauses.filter((c) => c.policy_version === current?.version), items = inboxItems(d, today);
  return d.organizations.map((o) => {
    const systems = d.systems.filter((s) => s.org_id === o.id), states = systems.map((s) => stateAt(d.entries, Infinity, s.id)).filter((s) => !!s);
    return { org_id: o.id, name: o.name, systems: systems.length, approved: states.filter((s) => s.status === "Approved").length,
      open_findings: states.reduce((n, s) => n + s.open.length, 0),
      overdue_reviews: items.filter((i) => i.org_id === o.id && i.days < 0 && (i.kind === "review_due" || i.kind === "awaiting_review")).length,
      overdue_items: items.filter((i) => i.org_id === o.id && i.days < 0).length,
      evidence_have: states.reduce((n, s) => n + clauses.filter((c) => s.ev[c.clause_id]).length, 0), evidence_total: systems.length * clauses.length, policy_version: current?.version ?? 0 };
  });
}
