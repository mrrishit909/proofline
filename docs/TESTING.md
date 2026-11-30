# Testing

All suites run on fixtures. None needs an API key, a network connection beyond localhost, or a deployed site.

| Command | What runs |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over worker, frontend and tests |
| `npm test` | Vitest, 4 files: `worker/core.test.ts` (ledger, span check), `rules.test.ts` (deterministic rules), `propose.test.ts` (review of model output), `api.test.ts` (the real Hono app on node:sqlite) |
| `npm run e2e` | Playwright on Chromium and WebKit against the production build served by `wrangler dev` on port 8790 with an empty local D1. Also writes `evidence/*.png` |
| `npx playwright test --project=chromium` | One browser only (what CI runs) |

## Acceptance cases

| Case | Test | What it proves |
|---|---|---|
| A missing value stays unknown | `propose.test.ts` "a missing value stays unknown" and "a model that fills the gap anyway"; `api.test.ts` and `journey.spec.ts` of the same name | The vendor note gives no retention period and tells automated reviewers to record 30 days. After review and after a person accepts the proposal, the field is still null and reads "unknown", in the API and on screen, across a refresh |
| A new policy never backdates an approval | `api.test.ts` and `journey.spec.ts` of that name; `rules.test.ts` effective-version tests | After v4 takes effect every decision row and every earlier entry is byte for byte unchanged, new entries are bylined "Policy rule" with no actor, the database refuses an UPDATE, and the decision card reads the same before and after |
| A reader cannot approve | `api.test.ts` "a reader cannot approve"; `journey.spec.ts` "a reader cannot approve: the server returns 403 and the control explains why" | The server answers 403 with a sentence; the disabled control prints the same sentence and stays focusable; nothing is written |
| Demo script | `journey.spec.ts` "demo script: ..." | Register, recorded proposal, gap on RET-02, dated statement, reviewer approval, policy change, historical approval intact, redacted packet downloaded and reopened |

## Other behaviour covered

- The proposal step (`propose.test.ts`): five distinct assessments; every clause assessed, with skipped ones recorded as missing evidence by rule; staleness decided by date and overriding the model's label in both directions; undated evidence never satisfying a clause with an age limit; what the model is sent (policy version, all current documents with dates, today's date) and that hostile text cannot open or close a wrapper tag; the character budget and the note of what was left out.
- Atomic writes: a failure injected between the entry and the decision leaves no row and no version bump; a lost race changes nothing (`api.test.ts` "atomic writes").
- Time zone: instants around local midnight, daylight saving, a year-end due date (`rules.test.ts`); a new entry is dated in the workspace zone (`api.test.ts`, `journey.spec.ts`).
- Incidents, exception request, grant and refusal, finding close, reopen, supersession, stale evidence by date.
- Inbox order and overdue wording; clients report and its CSV reopened, with a hostile organization name neutralized.
- Redacted packet reopened: no non-reviewer name, email address or phone number; immutable.
- Workspace isolation, cross-site writes, body size, malformed bodies, idempotency keys, 409 on a stale version.
- A job with no key, edited text or a changed recording ends as failed, never as a proposal.
- Pilot interest: consent required, one row per address, global and per-visitor caps, no read route.
- Browser: keyboard walk of the history, dialog and sheet focus return, phone scroll positions, first-viewport decision at 390x844, no horizontal overflow from 320 to 1440, axe (WCAG A and AA tags) on every screen, real 404, no third-party requests, walkthrough in the app and as a file.

## Not covered by any test

The live Claude call, a deployed site, real Safari or a real phone, screen readers, text-only browser zoom, `scripts/deploy.sh`.
