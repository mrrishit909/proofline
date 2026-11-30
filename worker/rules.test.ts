// The parts the commission assigns to code, never to the model: due dates, ownership, permissions,
// effective policy version by date, stale evidence by date, supersession, the as-of fold, redaction.
import { describe, expect, it } from "vitest";
import { type Clause, type Decision, type Entry, type EvidenceVersion, type PolicyVersion, UNDATED_WORDS, addDays, clientReport, currency, evidenceFlags, daysBetween, dueWords, inboxItems, isTimeZone, localParts, statusAfterClose, addMonths, affectedByPolicy, approvalBlock, cannot, clauseStat, decisionsAt, effectiveDateProblem,
  effectiveVersion, isDate, isStale, namesToRedact, nextEvidenceVersion, redactDeep, redactText, reviewDue, reworded, stateAt, statusAfterFiling } from "./rules";
import { sampleRows } from "./sample";

const S = sampleRows();
const V: PolicyVersion[] = S.policy_versions;

describe("due dates", () => {
  it("review is due 12 months after the decision date (clause REV-01)", () => {
    expect(reviewDue("2026-10-14")).toBe("2027-10-14");
    expect(reviewDue("2026-11-29")).toBe("2027-11-29");
  });
  it("a day that does not exist in the target month becomes that month's last day", () => {
    expect(reviewDue("2028-02-29")).toBe("2029-02-28");
    expect(addMonths("2026-08-31", 1)).toBe("2026-09-30");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2026-01-31", -2)).toBe("2025-11-30");
  });
  it("rejects strings that are not real dates", () => {
    expect(isDate("2026-02-30")).toBe(false);
    expect(isDate("2026-2-3")).toBe(false);
    expect(isDate("2026-02-28")).toBe(true);
  });
});

describe("effective policy version resolution by date", () => {
  it("picks the latest version whose effective date is on or before the date", () => {
    expect(effectiveVersion(V, "2026-01-11")).toBeNull();
    expect(effectiveVersion(V, "2026-01-12")?.version).toBe(1);
    expect(effectiveVersion(V, "2026-04-19")?.version).toBe(1);
    expect(effectiveVersion(V, "2026-04-20")?.version).toBe(2);
    expect(effectiveVersion(V, "2026-10-14")?.version).toBe(3);
  });
  it("a draft never applies, whatever the date", () => {
    expect(effectiveVersion(V, "2030-01-01")?.version).toBe(3);
  });
  it("putting v4 into effect later leaves every earlier date resolving to the version it had", () => {
    const later = V.map((v) => (v.version === 4 ? { ...v, status: "in_effect" as const, effective_date: "2026-11-29" } : v));
    expect(effectiveVersion(later, "2026-11-29")?.version).toBe(4);
    expect(effectiveVersion(later, "2026-11-28")?.version).toBe(3);
    for (const e of S.entries) expect(effectiveVersion(later, e.entry_date)?.version).toBe(e.policy_version);
  });
  it("a version cannot take effect in the past or before the version it replaces", () => {
    expect(effectiveDateProblem(V, "2026-11-28", "2026-11-29")).toMatch(/cannot take effect in the past/);
    expect(effectiveDateProblem(V, "2026-08-01", "2026-07-01")).toMatch(/before the version it replaces/);
    expect(effectiveDateProblem(V, "2026-11-29", "2026-11-29")).toBe("");
  });
});

describe("stale-evidence detection by date", () => {
  it("a document is stale once its date is more than the allowed months before the day it is read", () => {
    expect(isStale("2025-06-30", "2026-06-30", 12)).toBe(false);
    expect(isStale("2025-06-30", "2026-07-01", 12)).toBe(true);
    expect(isStale("2025-06-30", "2026-11-29", 12)).toBe(true);
  });
  it("an undated document or a clause with no age limit is never called stale", () => {
    expect(isStale(null, "2026-11-29", 12)).toBe(false);
    expect(isStale("2020-01-01", "2026-11-29", null)).toBe(false);
  });
  it("the sample subprocessor list is fine under v3 and stale under v4's 12-month wording", () => {
    const rows = S.systems.map((s) => ({ name: s.name, state: stateAt(S.entries, Infinity, s.id)! }));
    const l = { entryVersion: (seq: number) => S.entries.find((e) => e.seq === seq)?.policy_version, clauseText: (v: number, id: string) => S.clauses.find((c) => c.policy_version === v && c.clause_id === id)?.text,
      statementDate: (id: string | null) => S.evidence.find((e) => e.id === id)?.statement_date ?? null };
    const ven03 = (v: number) => S.clauses.find((c) => c.policy_version === v && c.clause_id === "VEN-03")!;
    expect(clauseStat(ven03(3), rows, "2026-11-29", l)).toMatchObject({ have: 1, total: 8, reeval: 0, stale: 0 });
    expect(clauseStat(ven03(4), rows, "2026-11-29", l)).toMatchObject({ have: 0, total: 8, reeval: 1, stale: 1 });
  });
});

describe("undated evidence", () => {
  it("is never called current: where a clause sets an age limit, the date is unknown and the clause is not satisfied", () => {
    expect(currency(null, "2026-11-29", 12)).toBe("undated");
    expect(currency("2025-06-30", "2026-11-29", 12)).toBe("stale");
    expect(currency("2026-06-30", "2026-11-29", 12)).toBe("current");
    expect(currency(null, "2026-11-29", null)).toBe("not_required");
    const ven03 = S.clauses.find((c) => c.policy_version === 4 && c.clause_id === "VEN-03")!;
    const l = { entryVersion: () => 4, clauseText: () => ven03.text, statementDate: () => null };
    expect(evidenceFlags(ven03, { seq: 40, evidence_id: "ev-x" }, "2026-11-29", l)).toEqual({ reeval: false, stale: false, undated: true });
    const state = { ...stateAt(S.entries, Infinity, "sys-f")!, ev: { "VEN-03": { seq: 40, evidence_id: "ev-x" } } };
    expect(clauseStat(ven03, [{ name: "F", state }], "2026-11-29", l)).toMatchObject({ have: 0, total: 1, undated: 1, stale: 0 });
    // The same document against a clause with no age limit counts.
    expect(clauseStat({ ...ven03, max_age_months: null }, [{ name: "F", state }], "2026-11-29", l)).toMatchObject({ have: 1, undated: 0 });
    expect(UNDATED_WORDS).toBe("Date unknown, cannot confirm it is current");
  });
});

describe("permissions and ownership", () => {
  const reviewer = { id: "m-imogen", display_name: "Imogen Adeyemi-Clarke", role: "reviewer" as const };
  const owner = { id: "m-tobias", display_name: "Tobias Rennick", role: "owner" as const };
  const reader = { id: "m-philippa", display_name: "Philippa Wren-Castellanos", role: "reader" as const };
  it("only a reviewer who neither owns the system nor filed its evidence can approve", () => {
    expect(cannot("approve", reviewer, { owner_id: "m-tobias", filed_by: ["m-tobias"] })).toBe("");
    expect(cannot("approve", owner, { owner_id: "m-tobias" })).toMatch(/Owners cannot approve their own system/);
    expect(cannot("approve", reader, { owner_id: "m-tobias" })).toMatch(/Readers can view records .* but cannot approve/);
    expect(cannot("approve", reviewer, { owner_id: "m-imogen" })).toMatch(/REV-02/);
    expect(cannot("approve", reviewer, { owner_id: "m-tobias", filed_by: ["m-imogen"] })).toMatch(/REV-02/);
  });
  it("evidence is filed by the owner of that record, not by another owner, a reviewer or a reader", () => {
    expect(cannot("file", owner, { owner_id: "m-tobias" })).toBe("");
    expect(cannot("file", owner, { owner_id: "m-kwabena" })).toMatch(/does not own this record/);
    expect(cannot("file", reviewer, { owner_id: "m-tobias" })).toMatch(/filed by the record owner/);
    expect(cannot("file", reader, { owner_id: "m-tobias" })).toMatch(/Readers cannot change a record/);
  });
  it("a reader can do nothing that writes; only a reviewer issues a policy version", () => {
    for (const a of ["register", "propose", "file", "approve", "reopen", "policy", "export"] as const) expect(cannot(a, reader, { owner_id: "m-tobias" })).not.toBe("");
    expect(cannot("policy", reviewer)).toBe("");
    expect(cannot("policy", owner)).toMatch(/Owners cannot put one into effect/);
  });
  it("every sample system is owned by a member with the owner role at the same client", () => {
    for (const s of S.systems) expect(S.members.find((m) => m.id === s.owner_id)).toMatchObject({ role: "owner", org_id: s.org_id });
  });
});

describe("the as-of fold", () => {
  const A = "sys-a";
  it("shows the record as it stood after each entry, with nothing overwritten", () => {
    expect(stateAt(S.entries, 20, A)).toBeNull();                          // not yet registered
    expect(stateAt(S.entries, 21, A)).toMatchObject({ status: "Registered", open: [], fields: { retention: [null, "unknown"], vendor: ["Notewell Labs, Inc.", "known"] } });
    expect(stateAt(S.entries, 23, A)).toMatchObject({ status: "Finding open", open: ["RET-02"], answered: [] });
    expect(stateAt(S.entries, 24, A)).toMatchObject({ status: "Awaiting review", open: ["RET-02"], answered: ["RET-02"], fields: { retention: ["180 days, per vendor statement dated 7 October 2026", "known"] } });
    expect(stateAt(S.entries, 25, A)).toMatchObject({ status: "Approved", open: [], decisions: ["dec-25"], fields: { due: ["14 October 2027", "known"] } });
  });
  it("an owner's filing answers a finding; only the reviewer's approval closes it", () => {
    expect(statusAfterFiling(["RET-02"], ["RET-02"])).toBe("Awaiting review");
    expect(statusAfterFiling(["RET-02", "VEN-01"], ["RET-02"])).toBe("Finding open");
    for (const e of S.entries.filter((e) => e.closes.length)) expect(S.members.find((m) => m.id === e.actor_id)?.role).toBe("reviewer");
  });
  it("a record with an unanswered finding cannot be approved without an exception that names it", () => {
    const open = stateAt(S.entries, 23, A)!;
    expect(approvalBlock(open)).toMatch(/RET-02 has no evidence on file/);
    expect(approvalBlock(open, "RET-02")).toBe("");
    expect(approvalBlock(stateAt(S.entries, 24, A)!)).toBe("");
    expect(approvalBlock(stateAt(S.entries, 25, A)!)).toMatch(/Nothing is waiting for review/);
  });
  it("a reopened review keeps the earlier decision", () => {
    const g = stateAt(S.entries, Infinity, "sys-g")!;
    expect(g).toMatchObject({ status: "Reopened", decisions: ["dec-4"], open: ["RET-01"] });
    expect(S.decisions.find((d) => d.id === "dec-4")).toMatchObject({ policy_version: 1, decided_date: "2026-02-11", review_due_date: "2027-02-11" });
  });
});

describe("supersession", () => {
  const d = (id: string, seq: number, supersedes: string | null): Decision => ({ ...S.decisions[0]!, id, system_id: "s", entry_seq: seq, supersedes_id: supersedes });
  it("the latest decision stands and the earlier ones are kept, oldest first", () => {
    const all = [d("d2", 9, "d1"), d("d1", 4, null), d("d3", 15, "d2")];
    expect(decisionsAt(all, "s", 3)).toEqual({ current: null, superseded: [] });
    expect(decisionsAt(all, "s", 10).current?.id).toBe("d2");
    expect(decisionsAt(all, "s", 10).superseded.map((x) => x.id)).toEqual(["d1"]);
    expect(decisionsAt(all, "s", Infinity).superseded.map((x) => x.id)).toEqual(["d1", "d2"]);
  });
  it("a new evidence version of the same kind points at the one it replaces", () => {
    const ev = (id: string, key: string, version: number): EvidenceVersion => ({ id, system_id: "s", evidence_key: key, version, title: "", body: "", statement_date: null, source: null, filed_by: "m", supersedes_id: null });
    expect(nextEvidenceVersion([], "s", "retention_statement")).toEqual({ version: 1, supersedes_id: null });
    expect(nextEvidenceVersion([ev("a", "retention_statement", 1), ev("b", "vendor_note", 1), ev("c", "retention_statement", 2)], "s", "retention_statement")).toEqual({ version: 3, supersedes_id: "c" });
  });
});

describe("policy change", () => {
  const of = (v: number): Clause[] => S.clauses.filter((c) => c.policy_version === v);
  it("finds reworded clauses by comparing text, and re-evaluates only decided records with evidence against them", () => {
    expect(reworded(of(3), of(4))).toEqual(["RET-02", "VEN-03"]);
    const states = S.systems.map((s) => ({ system_id: s.id, state: stateAt(S.entries, Infinity, s.id)! }));
    expect(affectedByPolicy(of(3), of(4), states)).toEqual([
      { system_id: "sys-a", clauses: ["RET-02"] }, { system_id: "sys-c", clauses: ["RET-02"] },
      { system_id: "sys-f", clauses: ["RET-02", "VEN-03"] }, { system_id: "sys-g", clauses: ["RET-02"] }]);
  });
});

describe("redaction rule", () => {
  const names = namesToRedact(S.members);
  it("keeps reviewers and removes every other personal name, with or without an honorific", () => {
    expect(names).toContain("Tobias Rennick");
    expect(names).toContain("Ngozi Okonkwo-Lindqvist");
    expect(names).not.toContain("Imogen Adeyemi-Clarke");
    expect(redactText("Approved by Imogen Adeyemi-Clarke for Dr. Ngozi Okonkwo-Lindqvist and Tobias Rennick", names)).toBe("Approved by Imogen Adeyemi-Clarke for [name redacted] and [name redacted]");
  });
  it("replaces a whole line that carries an email address or phone number, and leaves dates alone", () => {
    const t = "Stored in the Netherlands.\nYour account contact is Lionel Ferreira-Nakamura, lionel@minutely.example, +31 20 555 0142.\nCall (415) 555-0134.\nStatement dated 2026-10-07, 180 days.";
    expect(redactText(t, names)).toBe("Stored in the Netherlands.\n[contact details redacted]\n[contact details redacted]\nStatement dated 2026-10-07, 180 days.");
  });
  it("walks every string in a nested value", () => {
    expect(redactDeep({ a: ["ops@harrowfinch.example", { b: "by Kwabena Osei" }], n: 3, z: null }, names)).toEqual({ a: ["[contact details redacted]", { b: "by [name redacted]" }], n: 3, z: null });
  });
});

describe("the sample itself", () => {
  it("keeps the prototype's shape: 8 systems, 32 entries, the 14 October decision as entry 25", () => {
    expect(S.systems).toHaveLength(8);
    expect(S.entries).toHaveLength(32);
    expect(S.entries[24]).toMatchObject({ seq: 25, system_id: "sys-a", title: "Approved under policy v3", entry_date: "2026-10-14", policy_version: 3, decision_id: "dec-25" });
    expect(S.clauses.filter((c) => c.policy_version === 3)).toHaveLength(18);
    expect(S.clauses.filter((c) => c.policy_version === 4)).toHaveLength(20);
  });
  it("every entry carries a person, except none are rule entries in the seed", () => {
    for (const e of S.entries as Entry[]) { expect(e.actor_id).toBeTruthy(); expect(e.origin).not.toBe("rule"); }
  });
});

describe("calendar days in the workspace's time zone", () => {
  it("an instant just before and just after local midnight lands on the right local day", () => {
    // New York is UTC-5 in November: local midnight is 05:00 UTC.
    expect(localParts("2026-11-30T04:59:59Z", "America/New_York")).toEqual({ date: "2026-11-29", time: "23:59" });
    expect(localParts("2026-11-30T05:00:00Z", "America/New_York")).toEqual({ date: "2026-11-30", time: "00:00" });
    // The same instant is already the next day in UTC, and the day after in Kolkata.
    expect(localParts("2026-11-30T03:10:00Z", "America/New_York").date).toBe("2026-11-29");
    expect(localParts("2026-11-30T03:10:00Z", "UTC").date).toBe("2026-11-30");
    expect(localParts("2026-11-29T18:29:59Z", "Asia/Kolkata")).toEqual({ date: "2026-11-29", time: "23:59" });
    expect(localParts("2026-11-29T18:30:00Z", "Asia/Kolkata")).toEqual({ date: "2026-11-30", time: "00:00" });
  });
  it("follows daylight saving: London is UTC+1 in June and UTC in December", () => {
    expect(localParts("2026-06-30T23:30:00Z", "Europe/London")).toEqual({ date: "2026-07-01", time: "00:30" });
    expect(localParts("2026-12-31T23:30:00Z", "Europe/London")).toEqual({ date: "2026-12-31", time: "23:30" });
  });
  it("a due date computed from a late-evening approval uses the local day, across a year end", () => {
    const day = localParts("2027-01-01T04:30:00Z", "America/New_York").date;   // 23:30 on 31 December in New York
    expect(day).toBe("2026-12-31");
    expect(reviewDue(day)).toBe("2027-12-31");
    expect(reviewDue(localParts("2027-01-01T04:30:00Z", "UTC").date)).toBe("2028-01-01");
  });
  it("knows a real zone from a made-up one, and does day arithmetic without a clock", () => {
    expect(isTimeZone("America/New_York")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysBetween("2026-11-29", "2026-12-01")).toBe(2);
    expect(daysBetween("2026-12-01", "2026-11-29")).toBe(-2);
  });
});

describe("review inbox", () => {
  const book = { ...S, incidents: [], exception_requests: [] };
  const items = inboxItems(book, "2026-11-29");
  it("is ordered by due date, earliest first, with every due date computed from recorded dates", () => {
    expect(items.map((i) => i.due)).toEqual(items.map((i) => i.due).slice().sort());
    const of = (sys: string, kind: string) => items.filter((i) => i.system_id === sys && i.kind === kind);
    expect(of("sys-d", "finding").map((i) => [i.clause_id, i.due, i.days])).toEqual([["DAT-02", "2026-09-13", -77], ["RET-02", "2026-09-13", -77], ["VEN-02", "2026-09-13", -77]]);   // opened 14 August + 30 days
    expect(of("sys-e", "finding")[0]).toMatchObject({ clause_id: "RET-02", due: "2026-12-03", days: 4 });                                  // opened 3 November + 30 days
    expect(of("sys-b", "awaiting_review")[0]).toMatchObject({ clause_id: "HUM-02", due: "2026-12-05", days: 6 });                          // filed 25 November + 10 days
    expect(of("sys-a", "review_due")[0]).toMatchObject({ due: "2027-10-14", days: 319 });
    expect(of("sys-h", "exception")[0]).toMatchObject({ clause_id: "RET-02", due: "2026-12-31" });
    expect(of("sys-c", "exception")[0]).toMatchObject({ clause_id: "RET-01", due: "2027-01-31" });                                          // the superseding decision's date, not the first one's
    expect(of("sys-c", "review_due")[0]).toMatchObject({ due: "2027-11-27" });
  });
  it("says overdue in words", () => {
    expect(dueWords(-77)).toBe("Overdue by 77 days");
    expect(dueWords(-1)).toBe("Overdue by 1 day");
    expect(dueWords(0)).toBe("Due today");
    expect(dueWords(1)).toBe("Due in 1 day");
    expect(inboxItems(book, "2027-10-15").find((i) => i.system_id === "sys-a" && i.kind === "review_due")!.days).toBe(-1);
  });
  it("an incident follow-up is due on its own date, and a pending exception request waits for a reviewer", () => {
    const e = (seq: number, system_id: string, patch: Partial<Entry>): Entry => ({ seq, system_id, entry_date: "2026-11-28", entry_time: null, title: "", actor_id: "m-tobias", origin: "human", ai_source: null,
      policy_version: 3, status: null, changes: null, evidence: [], opens: [], answers: [], closes: [], evidence_id: null, decision_id: null, run_id: null, ...patch });
    const more = { ...book, entries: [...S.entries, e(33, "sys-a", { opens: ["INC-01"], status: "Incident open" }), e(34, "sys-e", { status: "Exception requested" })],
      incidents: [{ id: "i1", system_id: "sys-a", opened_seq: 33, what: "Wrong recipient", discovered_date: "2026-11-27", follow_up: "Vendor to confirm", follow_up_owner: "Tobias Rennick", due_date: "2026-12-12", filed_by: "m-tobias" }],
      exception_requests: [{ id: "x1", system_id: "sys-e", clause_id: "RET-02", reason: "r", scope: "s", lapses_date: "2027-01-31", requested_by: "m-marguerite", requested_seq: 34 }] };
    const got = inboxItems(more, "2026-11-29");
    expect(got.find((i) => i.kind === "incident")).toMatchObject({ system_id: "sys-a", due: "2026-12-12", days: 13, what: "Incident follow-up: Vendor to confirm" });
    expect(got.find((i) => i.system_id === "sys-e" && i.kind === "exception")).toMatchObject({ clause_id: "RET-02", due: "2026-12-08", what: expect.stringMatching(/^Exception requested/) });
    expect(got.some((i) => i.system_id === "sys-e" && i.kind === "finding")).toBe(false);
  });
  it("closing the last open finding returns an approved record to Approved, and an undecided one to Registered", () => {
    expect(statusAfterClose({ ...stateAt(S.entries, 25, "sys-a")!, open: ["INC-01"] }, "INC-01")).toBe("Approved");
    expect(statusAfterClose(stateAt(S.entries, Infinity, "sys-e")!, "RET-02")).toBe("Registered");
    expect(statusAfterClose(stateAt(S.entries, Infinity, "sys-d")!, "RET-02")).toBe("Finding open");
  });
});

describe("client report", () => {
  it("counts systems, open findings, overdue reviews and evidence per client organisation", () => {
    const r = clientReport({ ...S, incidents: [], exception_requests: [] }, "2026-11-29");
    expect(r.map((x) => [x.name, x.systems, x.approved, x.open_findings, x.overdue_reviews, x.overdue_items, x.evidence_have, x.evidence_total])).toEqual([
      ["Harrow & Finch Creative Agency", 2, 1, 1, 0, 0, 23, 36],
      ["Okonkwo-Lindqvist Dental Partnership", 2, 1, 4, 0, 3, 19, 36],
      ["Tidewater Community Legal Clinic", 2, 1, 1, 0, 0, 23, 36],
      ["Marlow Street Bookkeeping Cooperative", 2, 1, 2, 0, 0, 22, 36]]);
    // A year on, every review that was due has passed its date.
    expect(clientReport({ ...S, incidents: [], exception_requests: [] }, "2027-12-01").map((x) => x.overdue_reviews)).toEqual([2, 1, 1, 2]);
  });
});
