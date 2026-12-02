# Architecture

One Cloudflare Worker (`worker/index.ts`, Hono) serves the built React frontend from `dist/` and the same-origin `/api/*` routes. One D1 database holds everything. There is no other service, queue or bucket, and the app makes no third-party request.

## Data flow

1. **Session.** `POST /api/demo/start` creates a disposable workspace, seeds it from `worker/sample.ts` and sets a signed httpOnly cookie. Every later request re-reads role, organization and time zone from the database and scopes every query by `workspace_id`.
2. **Read.** `GET /api/workspace` returns the workspace's rows. The browser folds them with `stateAt()` from `worker/rules.ts`: the record as it stood after any entry. The inbox, the clients report, the landing page and exported packets use the same functions.
3. **Write.** Each mutation in `worker/domain.ts` builds a `Tx`: a version guard, the history entry, any decision, evidence, incident or request row, and the audit event. `Tx.commit()` sends them as one D1 `batch`, which is one transaction. `entries`, `decisions` and `exports` also carry triggers that abort any UPDATE.
4. **Export.** `POST /api/exports` builds a snapshot of one record as of one entry, runs `redactDeep()` over every string, and stores the result. The packet page and the JSON download read only the stored text.

## The model and code boundary

The Claude step proposes; code and people decide.

| Model (`worker/propose.ts`, prompt `propose-v3`) | Code (`worker/rules.ts`, `worker/propose.ts`, `worker/spans.ts`) | People |
|---|---|---|
| Proposes five inventory fields, each known, inferred or unknown | Forces unknown when there is no value; discards inferred vendor and retention; downgrades "known" without a verified excerpt; keeps retention unknown unless the evidence is dated | The owner accepts or dismisses the proposal |
| Assesses every clause as satisfied, gap, missing evidence, stale evidence or contradiction, with an excerpt, what is missing and a review question | Rejects clause IDs that are not in the policy version in effect; verifies each excerpt against the stored documents; fills in clauses the model skipped as missing evidence; confirms or imposes staleness by date and never clears a stale answer the model gave; refuses "satisfied" for an undated document where a clause sets an age limit | A reviewer approves, grants or refuses an exception, closes a finding |
| Reports text addressed to an AI | Has no field for a decision in its schema | |
| | Due dates, permissions, effective policy version, staleness, supersession, re-evaluation, redaction | |

Nothing the model wrote enters the history until a person accepts it, and the entry is then marked "AI-suggested, accepted by <name>". In fixture mode `fixtures/recorded-proposal.json` is parsed by the same Zod schema and reviewed by the same function as a live result would be.

## The ledger

`worker/meter.ts` (copied from bidpilot, see its first line) is the only module that imports the Anthropic SDK. `meteredClaude()` counts input tokens with the free endpoint, reserves the worst case (counted input plus the full output allowance) against the `budget` row in one atomic UPDATE, calls the API with no retries, and settles from the response usage. A 4xx releases the reservation; a timeout or 5xx keeps it as "unknown" until a person reconciles it. Paid work is refused when there is no key, the cap (30 USD, `migrations/0001_ledger.sql`) would be exceeded, the kill switch is on or the price table is more than 45 days old. Only a `pilot` workspace on a server with a key takes this path; the public demo never does. No call has been made.

## Time

Instants are stored in UTC. Calendar days are days in the workspace's `time_zone`, read with `localParts()`. A decision stores the day and the policy version in effect when it was made and nothing recomputes them.

## Files

`worker/index.ts` routes, `domain.ts` seed, mutations, job, packets, `rules.ts` pure rules, `propose.ts` prompt, schema and review, `sample.ts` data, `meter.ts`, `lib.ts`, `spans.ts` shared spine. `src/` screens. `migrations/` numbered SQL. Contract: `docs/API.md`.
