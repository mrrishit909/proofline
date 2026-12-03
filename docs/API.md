# Proofline API

Same-origin JSON under `/api/*`, served by the Worker in `worker/index.ts`. Rules live in `worker/rules.ts` (pure, unit tested) and `worker/domain.ts`.

## Conventions

- **Auth.** Signed httpOnly `pl_session` cookie (HMAC-SHA-256, SameSite=Lax, 24 h for demo). The cookie names a workspace and a member; role, organization and workspace kind are read from the database on every request. No session: `401 no_session`.
- **Workspace scope.** Every query filters by the session's `workspace_id`. A row in another workspace answers `404`, never `403`.
- **Roles.** `owner` (a client's accountable person; acts only on systems they own), `reviewer` (the partner's staff), `reader`. Refusals are `403 forbidden` and the message is the same sentence the interface prints under the disabled control (`cannot()` in `worker/rules.ts`).
- **Limits.** Request body 16 KB (`413 too_large`). Every body is parsed with Zod (`400 bad_request` with `issues`). Tool description 20 to 8000 characters; single-line fields 60 to 300.
- **Cross-site writes.** A non-GET request whose `Origin` host differs is refused: `403 cross_origin`.
- **Errors.** `{ "error": { "code", "message", ...extra } }`.
- **Optimistic concurrency.** Each system has a `version`, bumped by every entry. Mutations send the version they read; a mismatch is `409 version_conflict` with `current_version`, and nothing is written.
- **Idempotency.** Registration, proposal jobs and exports take a client `idempotency_key` (8 to 64 of `A-Za-z0-9_-`). Repeating a key returns the first result with `reused: true`.
- **Atomic writes.** Each mutation is one D1 `batch` (one transaction): the version guard, the history entry, any decision, evidence, incident or request row, and the audit event are all written or none is. A stale version fails a CHECK inside the batch (`tx_guard`), so a writer that lost a race changes nothing.
- **Time.** Instants (`created_at`, `filed_at`) are stored in UTC. Calendar days (`entry_date`, decision and due dates, "today") are days in the workspace's `time_zone` (IANA name; the sample uses `America/New_York`). `entry_time` is the local wall time and is null when it was not recorded.
- **History is append-only.** `entries`, `decisions` and `exports` have database triggers that abort any UPDATE. The record as of an entry is `stateAt(entries, seq, system)`.
- **Audit.** Every mutation writes `audit_events` (`GET /api/audit`).
- **Headers.** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`.

## Session and demo

| Method and path | Who | Body | Success |
|---|---|---|---|
| `POST /api/demo/start` | anyone | `{ role? }` (default reviewer) | `201 { workspace_id, member, counts, expires_at }`, sets the cookie. Creates a disposable workspace and seeds the sample. `503 demo_full` at 400 live demos. |
| `POST /api/demo/reset` | demo session | none | `200 { workspace_id, counts }`. Wipes and reseeds this workspace only. Idempotent. `403 not_demo` otherwise. |
| `POST /api/demo/actor` | demo session | `{ member_id }` | `200 { member }`, reissues the cookie as that member. |
| `GET /api/session` | session | | `{ workspace, member, analysis_mode: "recorded" or "live", recorded_label, time_zone, today }` (`today` is the workspace's local day) |
| `GET /api/workspace` | session | | Organizations, members (no contact details), systems, policy versions and clauses, entries, decisions, evidence versions, findings, proposals awaiting a person, recent jobs, export list. Entries capped at 2000. |
| `GET /api/audit` | session | | Last 50 audit events. |

`analysis_mode` is `live` only for a `pilot` workspace on a server with `ANTHROPIC_API_KEY`. A demo workspace is always `recorded`.

## Pilot sign-in and input

| Method and path | Who | Body | Success |
|---|---|---|---|
| `POST /api/login` | anyone | `{ workspace_id, invite_code }` | `200 { workspace_id, member }`, sets a 7-day pilot session cookie. `401 bad_login` with one message for a wrong code, an unknown workspace and a sample workspace. `429 rate_limited` after 5 attempts per visitor and workspace in 15 minutes. Codes are compared as SHA-256 hashes, every row, with no early exit. |
| `POST /api/logout` | anyone | none | `200 { ok: true }`, clears the cookie. |
| `PUT /api/policy/draft` | pilot only: a reviewer, or the owner when the workspace has no reviewer | `{ clauses: [{ clause_id, title, text, field?, requires_dated?, max_age_months? }] }`, 1 to 40 clauses, text up to 1,000 characters, body limit 64 KB | `200 { version, clauses }`. Replaces the draft for the next version. `403 not_pilot` in the sample. `422 duplicate_clause`, `duplicate_field`. `policy.draft` |
| `POST /api/systems/:id/documents` | the system's owner | `{ version, title, body, statement_date? }`, body 20 to 12,000 characters | `201 { seq, evidence_id }`. Files one evidence document as text. The same title again is a new version that supersedes the last. Claims no clause. `422 bad_date`. `evidence.document` |

`GET /api/session` also returns `live { available, reason, message }` and `live_model`. A pilot workspace has `analysis_mode: "live"`; `live.reason` is `no_key`, `unknown_model`, `stale_prices`, `ledger_unavailable`, `kill_switch` or `cap_reached` when a paid call cannot be made, and `demo` in the sample. `POST /api/systems/:id/proposal` in a pilot workspace answers `422 live_unavailable` with that reason and message, and never falls back to the recorded example.

## Records

| Method and path | Allowed | Body | Success and audit event |
|---|---|---|---|
| `POST /api/systems` | owner | `{ idempotency_key, name, description, statement_date? }` | `201 { system, seq, reused }`. Stores the description as evidence (`vendor_note` v1) and appends "System registered". Unstated fields are `unknown`. `system.register` |
| `POST /api/systems/:id/proposal` | the system's owner | `{ idempotency_key }` | `202 { job, reused }` (or `200` when reused, including any run still in flight for that system). `422 no_recording` when the workspace is recorded and the text is not the recorded sample. `job.create` |
| `GET /api/jobs/:id` | session | | `{ job }` with `status` queued, running, reviewable, failed or cancelled, `mode`, `error` (short code), `result` (JSON: run ID, model, prompt version, policy version, counts). |
| `POST /api/jobs/:id/cancel` | owner, reviewer | none | `200 { job }`; `409 already_finished`. `job.cancel` |
| `POST /api/proposals/:id/accept` | the system's owner | `{ version }` | `200 { seq }`. Appends one AI-suggested entry for the inventory fields and one per finding opened. `409 already_decided`. `proposal.accept` |
| `POST /api/proposals/:id/dismiss` | the system's owner | none | `200 { dismissed: true }`. Nothing enters history. `proposal.dismiss` |
| `POST /api/systems/:id/evidence` | the system's owner | `{ version, kind: "retention_statement", period, statement_date, source }` | `201 { seq, evidence_id }`. New evidence version (supersedes the previous one of that kind), answers an open RET-02 finding, sets status by rule. `422 bad_date` for an impossible or future date. `evidence.file` |
| `POST /api/systems/:id/decision` | a reviewer who is not the owner and filed none of the evidence since the last decision | `{ version, exception?: { clause_id, reason, lapses_date } }` or `{ version, exception_request_id }` (grants the pending request; the decision takes its scope) | `201 { seq, decision_id }`. Records reviewer, owner, scope, the policy version in effect today, review due date (12 months), and closes answered findings. `422 not_approvable`, `unknown_clause`, `bad_date`. `decision.approve` |
| `POST /api/systems/:id/incidents` | the system's owner or a reviewer | `{ version, what, discovered_date, follow_up, follow_up_owner, due_date }` | `201 { seq }`. Opens a finding against INC-01 with a dated follow-up. `422 bad_date`, `incident_open`. `incident.file` |
| `POST /api/systems/:id/findings/:clause/close` | a reviewer who is not the owner | `{ version, note }` | `201 { seq }`. Closes that open finding; the status becomes what the remaining history implies. `422 not_open`. `finding.close` |
| `POST /api/systems/:id/exception-requests` | the system's owner | `{ version, clause_id, reason, scope, lapses_date }` | `201 { seq, request_id }`. For an open finding with no evidence; lapse date after today. Pending until any decision follows. `exception.request` |
| `POST /api/systems/:id/exception-requests/:rid/refuse` | a reviewer who is not the owner | `{ version, reason }` | `201 { seq }`. Adds "Exception refused" with the reason; the finding stays open and the owner may ask again. `422 no_request`. `exception.refuse` |
| `PUT /api/workspace/settings` | reviewer | `{ time_zone }` (IANA name) | `200 { time_zone, today }`. New entries are dated in the new zone; recorded days do not move. `422 bad_time_zone`. `workspace.time_zone` |
| `POST /api/systems/:id/reopen` | the owner or a reviewer | `{ version, reason }` | `201 { seq }`. Adds an entry; the decision row is untouched. `422 no_decision`, `already_reopened`. `review.reopen` |
| `POST /api/policy/:v/effect` | reviewer | none | `200 { version, effective_date, affected: [{ system_id, clauses }] }`. Effective today, never earlier. Appends one "Policy rule" entry (no actor) per decided record with evidence against a reworded clause. `409 already_in_effect`, `422 out_of_order`. `policy.in_effect` |

Job error codes: `no_recording`, `no_evidence`, `no_policy`, `timeout`, `refusal`, `truncated`, `malformed`, `provider_error`, and the ledger refusals `no_key`, `kill_switch`, `stale_prices`, `unknown_model`, `prompt_too_large`, `cap_reached`, `ledger_unavailable`, `duplicate_run`. A failed job stores no proposal.

## The proposal (model output after code review)

The model is sent today's date in the workspace time zone, the policy version in effect with every clause (and any evidence age limit), and every current evidence document for the system, newest first, each with its id and date or "undated". Whole documents only, up to 24,000 characters; anything left out is named to the model and in `payload.omitted`. All untrusted text is entity-escaped so it cannot open or close a wrapper tag.

`proposals.payload`, produced by `reviewProposal()` from the model's structured output (schema `Proposal`, prompt `propose-v3`):

- `fields.{vendor,purpose,data,scope,retention}`: `{ value, basis: known|inferred|unknown, excerpt, excerpt_status, note }`. Code forces `unknown` when the value is null; downgrades `known` without a verified excerpt; discards inferred values for vendor and retention; keeps retention unknown unless the evidence is dated.
- `findings[]`: one per clause of the version in effect, in policy order: `{ clause_id, clause_title, assessment: satisfied|gap|missing_evidence|stale_evidence|contradiction, excerpt, excerpt_status: verified|not_found|ambiguous|empty|none, evidence_id, span, missing, review_question, note, by_rule, opens }`. A clause the model skipped is `missing_evidence` with `by_rule`. `satisfied` is only kept for a verified excerpt. The date rule can confirm staleness or impose it (`stale_by: "date_rule"`); it never clears it. When the model answers `stale_evidence` and no rule says so (the clause has no age limit in data, or the document's own date is inside it), the answer stands with `stale_by: "model"` and a note that it is the model's reading. Nothing in review turns any answer into `satisfied`. An undated document can never satisfy a clause with an age limit. Which clause an inventory field answers, and whether it asks for a dated statement, is policy data (`policy_clauses.field`, `requires_dated`): a clause mapped to an unknown field cannot be satisfied, and a retention period needs a dated document only when the mapped clause asks for one. A quote is matched against the stored text; if the model copied an entity from the escaped prompt (`&amp;`, `&lt;`, `&gt;`, `&quot;`) it is turned back first, and the stored excerpt is the unescaped text. `opens` marks what acceptance turns into an open finding: gap, contradiction, stale evidence, and missing evidence for a clause mapped to an unknown field.
- `documents[]`, `omitted[]`, `today`: what was read, what was left out, and the day the dates were judged against.
- `rejected[]`: findings dropped by code, for example a clause ID that does not exist in the policy version in effect.
- `embedded_instructions[]`: text in the evidence addressed to an AI, reported as content.

## Exports

| Method and path | Allowed | Body | Success |
|---|---|---|---|
| `POST /api/exports` | the system's owner or a reviewer | `{ idempotency_key, system_id, as_of_seq }` | `201 { id, created_at, reused }`. Stores a redacted snapshot of the record as of that entry. `404` when the entry is not on that record. `export.create` (with the SHA-256 of the stored text) |
| `GET /api/exports/:id` | session | | `{ id, created_at, sha256, snapshot }` |
| `GET /api/exports/:id/json` | session | | The stored text as a download (`Content-Disposition: attachment`). |

Redaction is applied to every string in the snapshot as the last step (`redactDeep`): names of members who are not reviewers become `[name redacted]`; any line carrying an email address or phone number becomes `[contact details redacted]`. Known ceiling: a person named in free text who is not a member, on a line with no contact detail, is not caught.

## Inbox and client report

Both screens read `GET /api/workspace` (which also returns `incidents`, `exception_requests` and `time_zone`) and compute with `inboxItems()` and `clientReport()` in `worker/rules.ts`. Due dates are rules in code: an open finding 30 days after it was opened, filed evidence or a request 10 days after filing, an incident follow-up on its own date, an exception on its lapse date, a review 12 months after the decision.

| Method and path | Allowed | Success |
|---|---|---|
| `GET /api/reports/clients.csv` | session; an owner gets only their own organization | CSV download, one row per client organization: systems, approved, open findings, overdue reviews, overdue items, evidence on file and possible (clause counts), policy version, as-of day. Cells are formula-safe (`csvCell`). |

## Pilot interest (public)

`POST /api/pilot-interest` with `{ email, organisation, note?, consent: true }` answers `201 { received: true }`. No session. Stored in `pilot_interest`; one row per address; at most 20 accepted per hour in all and 3 per visitor (`429 too_many`). The visitor is a SHA-256 of the network address keyed with the server secret; the address is not stored. No route reads the table.

## Indexing

`/`, `/pricing` and `/walkthrough` are indexable. Every other shell route and every API response carries `X-Robots-Tag: noindex`; `robots.txt` disallows them.

## Operator

`GET /api/admin/ledger` with header `X-Admin-Token` equal to the `ADMIN_TOKEN` secret returns the product-wide budget row, ledger totals by status and the 50 most recent runs. Without the secret configured it is `404`. No workspace route returns budget figures.

`POST /api/admin/eval`, same token rule (404 without the secret, 401 on a wrong token), never linked from the app. It runs one labeled evaluation case through the live Claude step and writes no workspace data.

- Body: `{ run_id, model, input, context? }`. `input` is an evaluation case's `input` object verbatim: `{ systemName, policyVersion, clauses[{ clause_id, title, text }], evidenceTitle, evidenceBody }`. Clauses may also carry `max_age_months`, `field` and `requires_dated`. `context` is optional and is the case's own `context` object: `documents[{ title, body, statementDate }]` sends several dated documents, newest first, in place of the single body; `statementDate` dates the evidence document (otherwise it is undated), `policyEffectiveDate`, `today`, and `staleCheck { clause, asOf, maxAgeMonths }`, which gives that clause its age limit and sets the day dates are judged against. Without `context` the day is today in UTC. Body limit 16 KB.
- The request to the model is built by `proposalRequest()` and the answer is reviewed by `reviewProposal()`, the same two functions the live job uses. The ledger row has purpose `eval` and the given `run_id`.
- `200 { ok: true, output, raw, reviewed, model, prompt_version, cost_nano, latency_ms }`. `raw` is the model's parsed output. `reviewed` is the product's reviewed proposal. `output` is `reviewed` in the shape the evaluation scorer reads, with the five assessments mapped to its four words: satisfied to supported, gap and missing_evidence to gap, stale_evidence to insufficient, contradiction to contradiction.
- `200 { ok: false, reason, cost_nano }` for a refusal, a truncated answer or a malformed one.
- `402 { error: { code } }` when the paid call is refused: `no_key`, `unknown_model`, `stale_prices`, `prompt_too_large`, `duplicate_run`, `cap_reached`, `kill_switch`, `ledger_unavailable`. A repeated `run_id`, the kill switch and a cap that cannot fit the output allowance are refused before any SDK call.
- `502 { error: { code: "provider_error" } }` when the provider call fails; the reservation is held as unknown.
