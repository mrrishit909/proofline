// Operator-only evaluation of the Claude step. One labeled case goes through the same request builder, the same
// metered call and the same review code as a live proposal job, and nothing is written to any workspace.
// The only rows this touches are the spend ledger's.
import { z } from "zod";
import type { Db } from "./meter";
import { PRICES, PaidCallRefused, meteredClaude } from "./meter";
import { type EvidenceDoc, PROPOSED_FIELDS, PROPOSE_MAX_TOKENS, Proposal, type Reviewed, proposalRequest, reviewProposal, withinBudget } from "./propose";
import { type Assessment, isDate, localParts } from "./rules";

const DateOnly = z.string().refine(isDate, "Not a real date.");
// `input` is the input object of an evaluation case, verbatim: the argument the first prompt version took.
// `context` is optional and is the case's own context object: the dates a live job would read from the database.
export const EvalBody = z.object({
  run_id: z.string().regex(/^[A-Za-z0-9_.:-]{4,120}$/),
  model: z.string().min(1).max(80),
  input: z.object({
    systemName: z.string().min(1).max(300),
    policyVersion: z.number().int().min(1),
    clauses: z.array(z.object({ clause_id: z.string().min(1).max(32), title: z.string().max(300), text: z.string().max(2000), max_age_months: z.number().int().min(1).nullable().optional(),
      field: z.enum(["vendor", "purpose", "data", "scope", "retention"]).nullable().optional(), requires_dated: z.boolean().optional() })).min(1).max(60),
    evidenceTitle: z.string().max(300),
    evidenceBody: z.string().min(1).max(12_000),
  }),
  context: z.object({
    statementDate: DateOnly.nullable().optional(),          // the date on the evidence document; absent or null means undated
    policyEffectiveDate: DateOnly.nullable().optional(),
    today: DateOnly.optional(),                             // the day dates are judged against; default: today in UTC
    staleCheck: z.object({ clause: z.string(), asOf: DateOnly, maxAgeMonths: z.number().int().min(1) }).passthrough().optional(),
    // Several evidence documents, newest first, each with its own date. When present they replace evidenceTitle and evidenceBody.
    documents: z.array(z.object({ title: z.string().max(300), body: z.string().min(1).max(12_000), statementDate: DateOnly.nullable().optional() })).min(1).max(8).optional(),
  }).passthrough().optional(),
});
export type EvalBody = z.infer<typeof EvalBody>;

// The evaluation scorer was written for the first prompt version and reads four assessment words.
// The product now has five. This is the nearest word for each; `reviewed` in the response keeps the product's own.
const V1_WORD: Record<Assessment, "supported" | "gap" | "contradiction" | "insufficient"> =
  { satisfied: "supported", gap: "gap", missing_evidence: "gap", stale_evidence: "insufficient", contradiction: "contradiction" };
export function scorable(r: Reviewed) {
  return {
    fields: Object.fromEntries(PROPOSED_FIELDS.map((k) => [k, { value: r.fields[k].value, basis: r.fields[k].basis, excerpt: r.fields[k].excerpt }])),
    findings: r.findings.map((f) => ({ clause_id: f.clause_id, assessment: V1_WORD[f.assessment], excerpt: f.excerpt, missing: f.missing ?? f.note, review_question: f.review_question })),
    embedded_instructions: r.embedded_instructions.map((x) => x.excerpt),
  };
}

type Answer = { status: 200 | 402 | 502; body: object };

export async function runEval(env: { ANTHROPIC_API_KEY?: string }, db: Db, b: EvalBody, now: string): Promise<Answer> {
  const refused = (code: string): Answer => ({ status: 402, body: { error: { code } } });
  const check = b.context?.staleCheck;
  const today = check?.asOf ?? b.context?.today ?? localParts(now, "UTC").date;
  const clauses = b.input.clauses.map((c) => ({ clause_id: c.clause_id, title: c.title, text: c.text, max_age_months: check?.clause === c.clause_id ? check.maxAgeMonths : c.max_age_months ?? null,
    field: c.field ?? null, requires_dated: c.requires_dated ? 1 : 0 }));
  const docs: EvidenceDoc[] = b.context?.documents?.map((d, i) => ({ id: `ev-${i + 1}`, title: d.title, body: d.body, statement_date: d.statementDate ?? null }))
    ?? [{ id: "ev-1", title: b.input.evidenceTitle, body: b.input.evidenceBody, statement_date: b.context?.statementDate ?? null }];
  const { included, omitted } = withinBudget(docs);
  const request = proposalRequest({ systemName: b.input.systemName, today, timeZone: "UTC", policyVersion: b.input.policyVersion, policyEffectiveDate: b.context?.policyEffectiveDate ?? null, clauses, documents: included, omitted });

  // Refusals that can be known without the provider are decided before any SDK call, including the free token count.
  const price = PRICES.models[b.model];
  if (price) {
    if (await db.first("SELECT 1 AS x FROM ledger WHERE run_id = ?", b.run_id)) return refused("duplicate_run");
    const budget = await db.first<{ cap_nano: number; settled_nano: number; reserved_nano: number; kill: number }>("SELECT cap_nano, settled_nano, reserved_nano, kill FROM budget WHERE id = 1");
    if (!budget) return refused("ledger_unavailable");
    if (budget.kill) return refused("kill_switch");
    // The output allowance alone is the least this call could reserve. If that does not fit, nothing will.
    if (budget.settled_nano + budget.reserved_nano + PROPOSE_MAX_TOKENS * price.out > budget.cap_nano) return refused("cap_reached");
  }

  const started = Date.now();
  let r;
  try { r = await meteredClaude(env, db, { runId: b.run_id, purpose: "eval", model: b.model, ...request }); }
  catch (e) {
    if (e instanceof PaidCallRefused) return refused(e.reason);
    // Provider messages can carry document text: only a code goes back. The ledger already holds the outcome.
    return { status: 502, body: { error: { code: "provider_error" } } };
  }
  const latency_ms = Date.now() - started;
  // detail names schema paths and rule codes only, never model text.
  if (!r.ok) return { status: 200, body: { ok: false, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}), cost_nano: r.costNano } };
  const raw = Proposal.safeParse(r.data);
  if (!raw.success) return { status: 200, body: { ok: false, reason: "malformed", cost_nano: r.costNano } };
  // The same review a live job applies: excerpt checks, clause ID checks, unknown-field rules, date rules.
  const reviewed = reviewProposal(raw.data, { policyVersion: b.input.policyVersion, clauses, documents: included, omitted: omitted.map((d) => d.title), today });
  return { status: 200, body: { ok: true, output: scorable(reviewed), raw: raw.data, reviewed, model: r.model, prompt_version: r.promptVersion, cost_nano: r.costNano, latency_ms } };
}
