# Proofline: working notes for Claude Code

Commission and plan: `~/Projects/five-builds-studio/FIVE-BUILDS.md` (section 2) and `PLAN.md`. Design: `design/proofline/brief.md`, `prototype.html`, `design/REVIEW.md` item 5. API contract: `docs/API.md`.

## Domain invariants (tests enforce these; do not weaken them)

- History is append-only. `entries`, `decisions` and `exports` have triggers that abort any UPDATE. `append()` in `worker/domain.ts` is the only writer of history. The record as of any entry is `stateAt()` in `worker/rules.ts`, used by the server, the workspace, the landing page and packets.
- A decision stores its reviewer, owner name, scope and the policy version in effect on the day. Nothing recomputes it. A new policy version takes effect today or later, never earlier, and adds "Policy rule" entries (no actor) for affected records. It edits nothing.
- A reopened review adds an entry; the earlier decision stays. A later decision points at the one it supersedes.
- Only a reviewer who is not the system's owner and filed none of the evidence since the last decision can approve, grant an exception or close a finding. An owner's filing answers a finding; it does not close it. The model can do none of these: its output schema has no decision field.
- Permissions are one function, `cannot()`. The server answers 403 with its sentence and the interface prints the same sentence under the disabled control.
- A missing value stays `unknown` (null value). `reviewProposal()` discards inferred values for vendor and retention, downgrades `known` without a verified excerpt, and keeps retention unknown unless the evidence is dated.
- Only code verifies an excerpt (`worker/spans.ts`). Unverified excerpts are shown as unverified and never count as evidence. A clause ID that is not in the policy version in effect is rejected.
- Nothing the model wrote enters history until a person accepts it. Every history row is marked "Human", "AI-suggested, accepted by <name>" or "Policy rule".
- Packets are immutable snapshots. Redaction (`redactDeep`) runs last over every string: non-reviewer names and any line with an email address or phone number.
- Every write of history is one D1 batch built by `Tx` in `worker/domain.ts`: guard, entry, decision or other row, audit event. Never write an entry outside a `Tx`.
- Instants are UTC; calendar days are days in the workspace's `time_zone` (`localParts()`). Never derive a day with `toISOString().slice(0, 10)`.
- Due dates in the inbox and the client report are computed by `inboxItems()` and `clientReport()`; nothing types one in except an incident's follow-up date and an exception's lapse date.
- Every query is scoped by the session's `workspace_id`. Every system mutation checks `version` (409 on mismatch) and writes an audit event.
- All text is untrusted. Zod on every body, 16 KB cap, React text rendering only. Never use `dangerouslySetInnerHTML`. No inline styles or scripts (CSP in `public/_headers`).
- Recorded output is always labeled "Recorded example, not a live analysis". A missing key, timeout, refusal, truncation or malformed response ends a job as `failed`, never as a proposal.

## Run

`npm run preview` (build + local D1 + Worker on port 8790, inspector 9240), `npm test`, `npm run e2e`, `npm run typecheck`. Details in `README.md`. Other products use 8787 to 8789, 8791 and 8799: leave them alone.

## Source policy

- Migrations: add a new numbered file. Never edit an applied one.
- `worker/meter.ts` is the only module that may import the Anthropic SDK. `meter.ts`, `lib.ts`, `spans.ts`, `core.test.ts` and `migrations/0001_ledger.sql` are copies from bidpilot (first line names the commit). Do not edit them here; fix upstream and copy again.
- `worker/rules.ts` stays pure: no I/O, no Zod, no Worker types. The frontend imports it.
- Sample data lives in `worker/sample.ts`; the recorded model output in `fixtures/recorded-proposal.json`. Both are hand-written and fictional.
- No ORM, state library, UI kit or CSS framework. Plain CSS with the brief's tokens.
- The characters U+2014 and U+2015 must not appear anywhere (files, copy, commits). Build one from a code point if code needs it.
- No invented customers, logos, testimonials or performance numbers.

## Budget boundary

- Hard cap for this product: 30 USD, in `migrations/0001_ledger.sql`. Smoke stage 2 USD. Nothing has been spent.
- Never export an API key into the shell or the Claude Code process. The key lives only in the Worker environment (`.dev.vars` locally, `wrangler secret` when deployed).
- The public demo never makes a paid call, with or without a key. Tests and CI are fixtures only.
- Do not deploy, push or create a remote without the owner asking.

## Release checklist

1. `npm run typecheck`, `npm test`, `npm run e2e` all green on Chromium and WebKit.
2. Open the screenshots in `evidence/` and read them: landing, workspace, inbox, clients and pricing at 1440, 1024, 768 and 390; proposal, packet, the three state shots.
3. Replace the placeholder `database_id` in `wrangler.jsonc`; apply migrations to a disposable D1 first.
4. Set `SESSION_SECRET` (and the API key only when live mode is being enabled) as secrets.
5. After deploy: check `/`, a refresh on `/workspace?entry=25`, the demo journey, a packet and its JSON, a 404, and that no paid call happened.
6. Record the commit, migration state, URL and spend in `five-builds-studio/STATE.json`.
