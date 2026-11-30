// The parts the commission assigns to code, never to the model: due dates, ownership, permissions,
// effective policy version by date, stale evidence by date, supersession, the as-of fold, redaction.
import { describe, expect, it } from "vitest";
import { type Clause, type Decision, type Entry, type EvidenceVersion, type PolicyVersion, addMonths, affectedByPolicy, approvalBlock, cannot, clauseStat, decisionsAt, effectiveDateProblem,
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
