// The synthetic sample, ported from the approved prototype. Every organization, person, vendor and record
// here is invented. The compact lists below are expanded into table rows by sampleRows(); the demo seed and
// the landing page both read that one result. Changes from the prototype are marked "build:".
import { type Basis, type Change, type Clause, type Decision, type Entry, type EvidenceVersion, type FieldKey, type Member, type PolicyVersion, type System,
  effectiveVersion, fmtDate, reviewDue } from "./rules";

export const PARTNER = "Calder Row Advisory";
// Calendar days in the sample are days in this zone. New entries are dated in it too.
export const TIME_ZONE = "America/New_York";
const IM = "Imogen Adeyemi-Clarke", DV = "Dmitri Vasilakopoulos-Hartmann", TR = "Tobias Rennick",
  NO = "Dr. Ngozi Okonkwo-Lindqvist", MS = "Marguerite St. John-Abernathy", KO = "Kwabena Osei";

export const ORGS = [
  { id: "org-harrow", name: "Harrow & Finch Creative Agency" },
  { id: "org-dental", name: "Okonkwo-Lindqvist Dental Partnership" },
  { id: "org-legal", name: "Tidewater Community Legal Clinic" },
  { id: "org-books", name: "Marlow Street Bookkeeping Cooperative" },
];

export const MEMBERS: (Member & { contact: string })[] = [
  { id: "m-imogen", display_name: IM, role: "reviewer", org_id: null, title: "Reviewer, Calder Row Advisory", contact: "imogen@calderrow.example" },
  { id: "m-dmitri", display_name: DV, role: "reviewer", org_id: null, title: "Reviewer, Calder Row Advisory", contact: "dmitri@calderrow.example" },
  { id: "m-tobias", display_name: TR, role: "owner", org_id: "org-harrow", title: "Operations lead", contact: "ops@harrowfinch.example" },
  { id: "m-ngozi", display_name: NO, role: "owner", org_id: "org-dental", title: "Practice owner", contact: "practice.manager@okonkwolindqvist.example" },
  { id: "m-marguerite", display_name: MS, role: "owner", org_id: "org-legal", title: "Supervising attorney", contact: "m.stjohn-abernathy@tidewaterclc.example" },
  { id: "m-kwabena", display_name: KO, role: "owner", org_id: "org-books", title: "Cooperative secretary", contact: "kwabena@marlowstreet.example" },
  // build: the prototype had a reader role but no named reader.
  { id: "m-philippa", display_name: "Philippa Wren-Castellanos", role: "reader", org_id: "org-harrow", title: "Client services director (read only)", contact: "philippa@harrowfinch.example" },
];
const BY_NAME = new Map(MEMBERS.map((m) => [m.display_name, m]));

const R: [id: string, no: string, org: number, name: string, owner: string][] = [
  ["A", "PL-0021", 0, "Meeting assistant (Notewell Scribe)", TR],
  ["B", "PL-0019", 0, "Campaign copy drafting assistant", TR],
  ["C", "PL-0005", 1, "Appointment reminder drafting", NO],
  ["D", "PL-0017", 1, "Radiograph triage notes (pilot)", NO],
  ["E", "PL-0026", 2, "Intake call transcription", MS],
  ["F", "PL-0012", 2, "Letter translation helper", MS],
  ["G", "PL-0001", 3, "Receipt matching assistant", KO],
  ["H", "PL-0010", 3, "Member FAQ chatbot", KO],
];

// Policy versions 1 to 3 are in effect on these dates. Version 4 is a draft until a reviewer puts it into effect.
const VER: Record<number, string> = { 1: "2026-01-12", 2: "2026-04-20", 3: "2026-09-01" };
export const DRAFT_VERSION = 4;

type C0 = { id: string; since: number; title: string; text: string; v4?: string; v4MaxAge?: number; field?: FieldKey; dated?: 1 };
const C: C0[] = [
  { id: "INV-01", since: 1, title: "Every AI system has an inventory entry", text: "Each AI tool in use for client or internal work is listed with its name, vendor and purpose before first use." },
  { id: "INV-02", field: "purpose", since: 1, title: "Purpose is stated in the business's own words", text: "The entry says what the tool is used for in plain terms a client would recognize, not the vendor's description." },
  { id: "OWN-01", since: 1, title: "A named person owns each system", text: "One named individual at the client organization is accountable for the tool." },
  { id: "OWN-02", since: 1, title: "The owner's contact is current", text: "A working contact for the owner is on file and checked at each review." },
  { id: "DAT-01", field: "data", since: 1, title: "Data categories are listed", text: "The entry lists the kinds of data the tool receives, including any personal data." },
  { id: "DAT-02", since: 1, title: "No special category data without a written exception", text: "Health, legal or financial records about identifiable people are not entered unless a dated exception is on file." },
  { id: "VEN-01", since: 1, title: "Vendor terms are on file", text: "The vendor's current terms or data processing agreement is filed with its date." },
  { id: "VEN-02", field: "vendor", since: 1, title: "Vendor is named with its legal entity", text: "The record names the company that provides the tool, not only the product." },
  { id: "RET-01", since: 1, title: "Storage location is stated", text: "The record says where the tool keeps data, by country or region." },
  { id: "RET-02", field: "retention", dated: 1, since: 1, title: "Retention period is stated", text: "A dated statement says how long the tool keeps the data it receives.",
    v4: "A dated statement says how long the tool keeps the data it receives. Recordings or transcripts that contain client personal data are kept no longer than 90 days." },
  { id: "HUM-01", since: 1, title: "A person checks output before it reaches a client", text: "Nothing the tool produces is sent to a client or the public without a named person reading it first." },
  { id: "REV-01", since: 1, title: "Reviewed at least every 12 months", text: "Each system has a review due date no more than 12 months after its last decision." },
  { id: "REV-02", since: 1, title: "The reviewer is not the owner", text: "The person who approves a system is not the person who owns it or who filed its evidence." },
  { id: "INC-01", since: 1, title: "Incidents are logged within 5 working days", text: "Any wrong, harmful or leaked output is entered in the record within five working days of discovery." },
  { id: "VEN-03", since: 2, title: "Subprocessor list is on file", text: "A list of the vendor's subprocessors is filed with its date.",
    v4: "A list of the vendor's subprocessors is filed, dated within the last 12 months.", v4MaxAge: 12 },
  { id: "HUM-02", since: 2, title: "People are told when AI is used with them", text: "Clients, callers or meeting attendees are told when an AI tool is recording, transcribing or drafting for them." },
  { id: "EXC-01", since: 3, title: "Exceptions carry an expiry date", text: "Every exception names the clause, the reason and the date it lapses." },
  { id: "INC-02", since: 3, title: "Follow-up has a named owner", text: "Each incident follow-up names who will do it and by when." },
  { id: "HUM-03", since: 4, title: "Recorded participants can opt out", text: "Anyone recorded or transcribed is given a way to decline before recording starts." },
  { id: "DAT-03", since: 4, title: "Training use of client data is stated", text: "The record says whether the vendor may train models on the data it receives, with the source of that statement." },
];

const K: Basis = "known", I: Basis = "inferred";
const U: Change = [null, "unknown"];
type P = Partial<Record<FieldKey, [string | null, Basis]>>;
type E0 = { d: string; t?: string; r: string; title: string; by: string; ai?: 1; src?: string; st?: string; ev?: string[]; open?: string[]; answers?: string[]; close?: string[]; p?: P;
  dec?: { kind: Decision["kind"]; scope: string; exc?: [clause: string, reason: string, lapses: string] };
  evd?: { key: string; title: string; date: string | null; source: string; body: string } };

// build: where the prototype let an owner's filing close a finding, the filing now answers it and the
// reviewer's approval closes it. Only a reviewer closes a finding.
const E: E0[] = [
  { d: "2026-01-19", r: "G", title: "System registered: Receipt matching assistant", by: KO, st: "Registered", ev: ["INV-01", "OWN-01", "OWN-02", "VEN-02"],
    p: { system: ["Receipt matching assistant", K], vendor: ["Ledgerleaf Software Ltd", K], purpose: ["Matches photographed receipts to bank lines for member businesses", K], owner: [KO, K], contact: ["kwabena@marlowstreet.example", K], data: U, scope: U, retention: U, due: U } },
  { d: "2026-01-19", r: "G", title: "Data categories proposed from the vendor description", by: KO, ai: 1, src: "the vendor product page", ev: ["DAT-01", "INV-02"],
    p: { data: ["Receipt images, supplier names, amounts, bank line references", I], scope: ["Member bookkeeping only; not payroll", I] } },
  { d: "2026-02-03", r: "G", title: "Vendor terms filed (dated 28 January 2026)", by: KO, ev: ["VEN-01", "RET-01", "RET-02"],
    p: { retention: ["7 years, per vendor terms dated 28 January 2026", K] },
    evd: { key: "vendor_terms", title: "Ledgerleaf terms of service", date: "2026-01-28", source: "vendor terms",
      body: "Ledgerleaf Software Ltd terms of service, dated 28 January 2026.\nReceipt images and the amounts read from them are stored in the United Kingdom.\nThey are kept for 7 years so that member businesses can meet their record-keeping duties, then deleted." } },
  { d: "2026-02-11", t: "10:40", r: "G", title: "Approved under policy v1", by: IM, st: "Approved", ev: ["REV-01", "REV-02", "HUM-01"],
    p: { scope: ["Member bookkeeping only; not payroll", K] }, dec: { kind: "Approved", scope: "Member bookkeeping only; not payroll" } },
  { d: "2026-03-02", r: "C", title: "System registered: Appointment reminder drafting", by: NO, st: "Registered", ev: ["INV-01", "INV-02", "OWN-01", "OWN-02", "VEN-02"],
    p: { system: ["Appointment reminder drafting", K], vendor: ["Chairside Messages Inc.", K], purpose: ["Drafts reminder texts and recall letters for the front desk to send", K], owner: [NO, K], contact: ["practice.manager@okonkwolindqvist.example", K], data: U, scope: U, retention: U, due: U } },
  { d: "2026-03-02", r: "C", title: "Data categories proposed: patient name, appointment time", by: NO, ai: 1, src: "the vendor setup guide", ev: ["DAT-01"],
    p: { data: ["Patient name, mobile number, appointment time; no clinical notes", I] } },
  { d: "2026-03-17", r: "C", title: "Finding opened: no named person checks messages before sending", by: IM, ai: 1, src: "the practice workflow note", open: ["HUM-01"], st: "Finding open" },
  // build: the prototype also counted this as evidence for VEN-03, a clause that did not exist until v2 took effect on 20 April.
  { d: "2026-04-08", r: "C", title: "Human check procedure and retention note filed", by: NO, ev: ["HUM-01", "RET-02", "VEN-01"], answers: ["HUM-01"], st: "Awaiting review",
    p: { retention: ["30 days, per practice note dated 8 April 2026", K], scope: ["Reminders and recalls only; never treatment advice", K] },
    evd: { key: "practice_note", title: "Front desk procedure and retention note", date: "2026-04-08", source: "practice note",
      body: "Practice note dated 8 April 2026.\nThe duty receptionist reads every reminder and recall letter before it is sent and initials the day sheet.\nChairside Messages keeps message drafts for 30 days and then deletes them." } },
  { d: "2026-04-27", t: "14:15", r: "C", title: "Approved under policy v2 with one exception", by: IM, st: "Approved", ev: ["REV-01", "REV-02", "DAT-02"], close: ["HUM-01"], open: ["RET-01"],
    dec: { kind: "Approved with exception", scope: "Reminders and recalls only; never treatment advice", exc: ["RET-01", "Storage region not confirmed by the vendor.", "2026-11-30"] } },
  { d: "2026-05-06", r: "H", title: "System registered: Member FAQ chatbot", by: KO, st: "Registered", ev: ["INV-01", "OWN-01", "OWN-02", "VEN-01", "VEN-02"],
    p: { system: ["Member FAQ chatbot", K], vendor: ["Answerwell Ltd", K], purpose: U, owner: [KO, K], contact: ["kwabena@marlowstreet.example", K], data: U, scope: U, retention: U, due: U } },
  { d: "2026-05-06", r: "H", title: "Purpose and scope proposed from the tool description", by: KO, ai: 1, src: "the tool description supplied by the owner", ev: ["INV-02", "DAT-01", "HUM-02"],
    p: { purpose: ["Answers member questions about filing dates and fees from the cooperative's own handbook", I], scope: ["Public website only; no account data", I], data: ["Free-text questions; may include names typed by members", I] } },
  { d: "2026-05-21", r: "F", title: "System registered: Letter translation helper", by: MS, st: "Registered", ev: ["INV-01", "INV-02", "OWN-01", "OWN-02", "VEN-01", "VEN-02", "RET-01", "RET-02", "DAT-01"],
    p: { system: ["Letter translation helper", K], vendor: ["Polyglot Desk GmbH", K], purpose: ["First-draft translation of client letters into Spanish, Vietnamese and Haitian Creole", K], owner: [MS, K], contact: ["m.stjohn-abernathy@tidewaterclc.example", K], data: ["Letter text with client names and addresses removed", K], scope: ["Outgoing general letters; not court filings", K], retention: ["Not stored after the session, per vendor terms dated 21 May 2026", K], due: U },
    evd: { key: "vendor_terms", title: "Polyglot Desk terms of use", date: "2026-05-21", source: "vendor terms",
      body: "Polyglot Desk GmbH terms of use, dated 21 May 2026.\nText submitted for translation is processed in Germany and is not stored after the session ends." } },
  { d: "2026-06-04", r: "F", title: "Finding opened: vendor subprocessor list not on file", by: DV, ai: 1, src: "the vendor terms", open: ["VEN-03"], st: "Finding open" },
  { d: "2026-06-18", t: "09:05", r: "H", title: "Approved under policy v2 with one exception", by: DV, st: "Approved", ev: ["REV-01", "REV-02"], open: ["RET-02"],
    p: { scope: ["Public website only; no account data", K] }, dec: { kind: "Approved with exception", scope: "Public website only; no account data", exc: ["RET-02", "The vendor has not said how long chat logs are kept.", "2026-12-31"] } },
  // build: the list is dated 30 June 2025 (the prototype said 2026), so the 12-month rule in v4 has a stale document to find.
  { d: "2026-07-09", r: "F", title: "Subprocessor list filed (dated 30 June 2025)", by: MS, ev: ["VEN-03"], answers: ["VEN-03"], st: "Awaiting review",
    evd: { key: "subprocessor_list", title: "Polyglot Desk subprocessor list", date: "2025-06-30", source: "vendor list",
      body: "Polyglot Desk GmbH subprocessors as of 30 June 2025.\nHosting: Nordkabel Rechenzentrum GmbH, Frankfurt.\nError monitoring: Lanternwatch Oy, Helsinki." } },
  { d: "2026-07-22", r: "F", title: "Approved under policy v2", by: IM, st: "Approved", ev: ["REV-01", "REV-02", "HUM-01", "HUM-02"], close: ["VEN-03"],
    dec: { kind: "Approved", scope: "Outgoing general letters; not court filings" } },
  { d: "2026-08-14", r: "D", title: "System registered: Radiograph triage notes (pilot)", by: NO, st: "Registered", ev: ["INV-01", "OWN-01", "OWN-02"],
    p: { system: ["Radiograph triage notes (pilot)", K], vendor: U, purpose: ["Suggests which X-rays a dentist should look at first", K], owner: [NO, K], contact: ["practice.manager@okonkwolindqvist.example", K], data: U, scope: U, retention: U, due: U } },
  { d: "2026-08-14", r: "D", title: "Inventory entry proposed; vendor and retention left unknown", by: NO, ai: 1, src: "a two-line email from the equipment supplier", ev: ["DAT-01"], open: ["VEN-02", "RET-02", "DAT-02"], st: "Finding open",
    p: { data: ["Dental radiographs with patient identifiers", I], scope: ["Pilot in one surgery room", I] } },
  { d: "2026-09-08", r: "B", title: "System registered: Campaign copy drafting assistant", by: TR, st: "Registered", ev: ["INV-01", "INV-02", "OWN-01", "OWN-02", "VEN-01", "VEN-02", "RET-01", "DAT-01"],
    p: { system: ["Campaign copy drafting assistant", K], vendor: ["Quillmark Technologies, Inc.", K], purpose: ["First drafts of ad copy and social captions from a client brief", K], owner: [TR, K], contact: ["ops@harrowfinch.example", K], data: ["Client briefs; no personal data", K], scope: ["Drafts only; an account lead edits before anything is sent", K], retention: ["Prompts kept 30 days, per vendor terms dated 2 September 2026", K], due: U },
    evd: { key: "vendor_terms", title: "Quillmark terms of service", date: "2026-09-02", source: "vendor terms",
      body: "Quillmark Technologies, Inc. terms of service, dated 2 September 2026.\nPrompts and drafts are stored in the United States and kept for 30 days." } },
  { d: "2026-09-15", t: "16:30", r: "B", title: "Finding opened: clients are not told that AI drafts their copy", by: IM, ai: 1, src: "the agency's client contract template", open: ["HUM-02"], st: "Finding open" },
  { d: "2026-09-22", r: "A", title: "System registered: Meeting assistant", by: TR, st: "Registered", ev: ["INV-01", "OWN-01", "OWN-02", "VEN-02"],
    p: { system: ["Meeting assistant (Notewell Scribe)", K], vendor: ["Notewell Labs, Inc.", K], purpose: U, owner: [TR, K], contact: ["ops@harrowfinch.example", K], data: U, scope: U, retention: U, due: U },
    evd: { key: "vendor_note", title: "Notewell Scribe vendor note", date: null, source: "vendor note supplied by the owner",
      body: "Notewell Scribe, provided by Notewell Labs, Inc.\nScribe joins calls on the calendar, records them, and writes a summary and a list of action items.\nIt receives voice recordings, transcripts, and the names and email addresses of attendees.\nRecordings are stored in the United States.\nSupport: help@notewell.example." } },
  { d: "2026-09-22", r: "A", title: "Inventory entry proposed from the vendor note", by: TR, ai: 1, src: "the vendor note supplied by the owner", ev: ["INV-02", "DAT-01", "VEN-01", "RET-01"],
    p: { purpose: ["Records client and internal calls, then writes a summary and action list", I], data: ["Voice recordings, transcripts, attendee names and email addresses", I], scope: ["Internal meetings and client calls", I] } },
  { d: "2026-09-29", r: "A", title: "Finding opened: policy requires a retention period; the vendor note gives none", by: IM, ai: 1, src: "policy clause RET-02 and the vendor note", open: ["RET-02"], st: "Finding open" },
  { d: "2026-10-09", r: "A", title: "Retention statement added: 180 days (statement dated 7 October 2026)", by: TR, ev: ["RET-02", "HUM-02"], answers: ["RET-02"], st: "Awaiting review",
    p: { retention: ["180 days, per vendor statement dated 7 October 2026", K], scope: ["Internal meetings and client calls where every attendee is told; not HR or legal meetings", K] },
    evd: { key: "retention_statement", title: "Retention statement: 180 days", date: "2026-10-07", source: "vendor statement",
      body: "Notewell Labs, Inc. confirms that recordings and transcripts are deleted 180 days after the meeting date. Statement dated 7 October 2026." } },
  { d: "2026-10-14", t: "11:20", r: "A", title: "Approved under policy v3", by: IM, st: "Approved", ev: ["REV-01", "REV-02", "HUM-01"], close: ["RET-02"],
    dec: { kind: "Approved", scope: "Internal meetings and client calls where every attendee is told; not HR or legal meetings" } },
  { d: "2026-10-20", r: "E", title: "System registered: Intake call transcription", by: MS, st: "Registered", ev: ["INV-01", "INV-02", "OWN-01", "OWN-02", "VEN-02"],
    p: { system: ["Intake call transcription", K], vendor: ["Plainspoken Audio Cooperative", K], purpose: ["Turns recorded intake calls into text for the duty paralegal", K], owner: [MS, K], contact: ["m.stjohn-abernathy@tidewaterclc.example", K], data: U, scope: U, retention: U, due: U } },
  { d: "2026-10-20", r: "E", title: "Inventory entry proposed; retention left unknown", by: MS, ai: 1, src: "the vendor onboarding email", ev: ["DAT-01", "VEN-01", "HUM-01", "HUM-02"],
    p: { data: ["Caller voice, names, case details", I], scope: ["Intake line only; callers hear a notice first", I] } },
  { d: "2026-11-03", r: "E", title: "Finding opened: policy requires a retention period; none was supplied", by: DV, ai: 1, src: "policy clause RET-02 and the vendor onboarding email", open: ["RET-02"], st: "Finding open" },
  { d: "2026-11-12", r: "G", title: "Review reopened: vendor moved hosting region", by: KO, st: "Reopened", open: ["RET-01"] },
  { d: "2026-11-19", r: "D", title: "Incident follow-up: pilot paused until the vendor is named", by: NO, st: "Paused", ev: ["INC-01", "INC-02"] },
  { d: "2026-11-25", r: "B", title: "Client disclosure wording filed; review requested", by: TR, ev: ["HUM-02", "HUM-01"], answers: ["HUM-02"], st: "Awaiting review",
    evd: { key: "disclosure_wording", title: "Client disclosure wording", date: "2026-11-25", source: "agency contract template",
      body: "Contract template clause dated 25 November 2026.\nFirst drafts of campaign copy may be prepared with an AI drafting tool. An account lead edits and approves every draft before it is sent to you." } },
  // build: the extension is a second decision that supersedes the first, so the new lapse date is a recorded fact and not only a title.
  { d: "2026-11-27", t: "15:50", r: "C", title: "Exception reviewed and extended to 31 January 2027", by: IM, st: "Approved", ev: ["EXC-01"],
    dec: { kind: "Approved with exception", scope: "Reminders and recalls only; never treatment advice", exc: ["RET-01", "Storage region still not confirmed by the vendor; reply promised for January.", "2027-01-31"] } },
];

export const LANDING_SYSTEM = "sys-a";   // the record the landing page opens with
export const SAMPLE_COUNTS = { organizations: ORGS.length, members: MEMBERS.length, systems: R.length, entries: E.length };

export type FindingRow = { id: string; system_id: string; clause_id: string; opened_seq: number; origin: "model" | "reviewer" | "rule"; assessment: string;
  evidence_id: string | null; excerpt: string | null; excerpt_status: string; missing: string | null; review_question: string | null; run_id: string | null };

export function sampleRows() {
  const policy_versions: PolicyVersion[] = [1, 2, 3, DRAFT_VERSION].map((v) => ({ version: v, status: VER[v] ? "in_effect" : "draft", effective_date: VER[v] ?? null, put_in_effect_by: VER[v] ? "m-imogen" : null }));
  const clauses: Clause[] = policy_versions.flatMap((pv) => C.filter((c) => c.since <= pv.version).map((c, i) => ({ policy_version: pv.version, clause_id: c.id, position: i,
    title: c.title, text: pv.version >= 4 && c.v4 ? c.v4 : c.text, max_age_months: pv.version >= 4 ? c.v4MaxAge ?? null : null, field: c.field ?? null, requires_dated: c.dated ?? 0 })));
  const systems: (System & { created_at: string })[] = R.map(([id, no, org, name, owner]) => ({ id: `sys-${id.toLowerCase()}`, record_no: no, org_id: ORGS[org]!.id, name,
    owner_id: BY_NAME.get(owner)!.id, version: 1, created_at: E.find((e) => e.r === id)!.d }));
  const entries: Entry[] = [], decisions: Decision[] = [], evidence: (EvidenceVersion & { filed_at: string })[] = [], findings: FindingRow[] = [];
  E.forEach((e, i) => {
    const seq = i + 1, system_id = `sys-${e.r.toLowerCase()}`, actor = BY_NAME.get(e.by)!, pv = effectiveVersion(policy_versions, e.d)!;
    const changes: Partial<Record<FieldKey, Change>> = { ...e.p };
    let decision_id: string | null = null, evidence_id: string | null = null;
    if (e.dec) {
      decision_id = `dec-${seq}`;
      const due = reviewDue(e.d);
      changes.due = [fmtDate(due), "known"];
      decisions.push({ id: decision_id, system_id, entry_seq: seq, kind: e.dec.kind, decided_by: actor.id, owner_name: R.find((r) => r[0] === e.r)![4], scope: e.dec.scope,
        policy_version: pv.version, policy_effective_date: pv.effective_date!, decided_date: e.d, decided_time: e.t ?? null, review_due_date: due,
        exception_clause: e.dec.exc?.[0] ?? null, exception_reason: e.dec.exc?.[1] ?? null, exception_lapses_date: e.dec.exc?.[2] ?? null,
        supersedes_id: decisions.filter((d) => d.system_id === system_id).at(-1)?.id ?? null });
    }
    if (e.evd) {
      evidence_id = `ev-${seq}`;
      const prev = evidence.filter((x) => x.system_id === system_id && x.evidence_key === e.evd!.key).at(-1);
      evidence.push({ id: evidence_id, system_id, evidence_key: e.evd.key, version: (prev?.version ?? 0) + 1, title: e.evd.title, body: e.evd.body, statement_date: e.evd.date,
        source: e.evd.source, filed_by: actor.id, filed_at: e.d, supersedes_id: prev?.id ?? null });
    }
    for (const c of e.open ?? []) findings.push({ id: `f-${seq}-${c}`, system_id, clause_id: c, opened_seq: seq, origin: e.ai ? "model" : "reviewer", assessment: e.dec?.exc ? "exception" : "gap",
      evidence_id: null, excerpt: null, excerpt_status: "none", missing: e.dec?.exc ? `Covered by a dated exception. ${e.dec.exc[1]}` : e.title.replace(/^[^:]+: /, ""), review_question: null, run_id: null });
    entries.push({ seq, system_id, entry_date: e.d, entry_time: e.t ?? null, title: e.title, actor_id: actor.id, origin: e.ai ? "ai_accepted" : "human", ai_source: e.src ?? null,
      policy_version: pv.version, status: e.st ?? null, changes: Object.keys(changes).length ? changes : null, evidence: e.ev ?? [], opens: e.open ?? [], answers: e.answers ?? [],
      closes: e.close ?? [], evidence_id, decision_id, run_id: null });
  });
  return { organizations: ORGS, members: MEMBERS, systems, policy_versions, clauses, entries, decisions, evidence, findings };
}
export type SampleRows = ReturnType<typeof sampleRows>;
