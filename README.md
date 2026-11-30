# Proofline

Review records for the AI tools a managed-service partner looks after on behalf of small clients. For each tool it keeps who approved it, on what evidence and under which version of the client's policy, and it can show the record as it stood after any entry in its history. It exports a redacted packet for answering a client questionnaire. It does not give legal advice or certify anything.

This build is a thin working journey in **fixture mode**. All data is synthetic: the partner, the four client organizations, the vendors and every person named are fictional.

## Quick start (demo mode, no accounts, no API key)

Needs Node 24 or later.

```
npm install
npm run preview        # builds, applies local D1 migrations, serves http://localhost:8790
```

Open http://localhost:8790 and press "See this record as it stood on any date". Then, in the workspace: switch to Owner, register a system (the sample vendor note is filled in), accept the proposal, add a dated retention statement, switch to Reviewer and approve, put policy v4 into effect, select the approval again, and export a packet. `npm run dev` does the same with a rebuild on change. The first run creates `.dev.vars` with a random local `SESSION_SECRET`; see `.env.example` for the variable names.

| Command | What it does |
|---|---|
| `npm run dev` | Vite build in watch mode plus `wrangler dev` with local D1 on port 8790 |
| `npm run build` | Static frontend to `dist/` |
| `npm run preview` | Production build served by the Worker locally |
| `npm run migrate:local` | Applies `migrations/` to the local D1 |
| `npm run seed` | Against a running local server: starts a demo workspace, resets it, checks both seeds match |
| `npm test` | Vitest: ledger, span check, deterministic rules, proposal review, API |
| `npm run e2e` | Playwright on Chromium and WebKit against the built app; also writes `evidence/*.png` |
| `npm run typecheck` | `tsc --noEmit` |

## What is fixture and what is live

| Part | In this build |
|---|---|
| Organizations, people, systems, policy pack, 32 history entries | Fixture. Hand-written in `worker/sample.ts`, ported from the approved prototype. |
| "AI-suggested" entries in the seeded history | Fixture. Written by hand; no model produced them. The workspace says so. |
| The proposal for a newly registered system | Recorded. `fixtures/recorded-proposal.json` was written by hand in the model's output format and is replayed through the real review code. It includes a missing retention period, an excerpt that is not in the note, a clause ID that does not exist and a line addressed to automated reviewers. It only matches the sample vendor note, unchanged; other text fails with "no recording". |
| Excerpt verification, known/inferred/unknown rules, clause ID check | Real. `worker/propose.ts` and `worker/spans.ts`, on every proposal. |
| Due dates, permissions, effective policy version, re-evaluation, staleness, supersession, the as-of fold, redaction | Real. `worker/rules.ts`, unit tested. |
| Append-only history, optimistic concurrency, audit log, immutable packets | Real, in `worker/domain.ts` and D1 (triggers in `migrations/0002_domain.sql`). |
| Claude API call | Written, not exercised. `worker/meter.ts` is the only module that calls the SDK. It runs only for a pilot workspace with `ANTHROPIC_API_KEY` set. No call has been made and nothing has been spent. |
| Evidence intake | Only a dated retention statement can be filed from the interface. |
| Exceptions | The approval route accepts a dated exception (tested); the interface has no control for it yet. |
| Review inbox, incident entry, policy editing, multi-client reporting, pricing page, pilot sign-in, file upload, deployment | Not built. Seeded history shows incident and exception entries read-only. |
| CI | `.github/workflows/ci.yml`: typecheck, unit tests, build, Chromium journey. Fixtures only, no secrets. Not yet run on GitHub: nothing has been pushed. |

To enable live mode later: create a pilot workspace and sign-in path, set `ANTHROPIC_API_KEY` and `SESSION_SECRET` with `wrangler secret put`, confirm the model IDs and prices in `worker/meter.ts`, and run one smoke call inside the smoke budget. The public demo stays recorded either way.

## Known limits

- Times on new entries are server time in UTC, so "today" can be a day ahead of a visitor west of Greenwich.
- A mutation is several SQL statements without a transaction. The version claim runs first, so writers cannot interleave, but a crash mid-way could leave a bumped version without its entry.
- The workspace loads its whole history in one request (capped at 2000 entries).
- Redaction is literal: member names and lines with an email address or phone number. A person named in free text who is not a member, on a line without contact details, is not caught.
- A record marked for re-evaluation can only be answered with a newer retention statement.
- Screen readers, real devices and 200% zoom have not been checked. WebKit was checked through Playwright, not Safari itself.

## Layout

```
worker/      Hono API: index.ts (routes), domain.ts (seed, mutations, job, packets), rules.ts (pure rules), propose.ts (prompt, schema, review), sample.ts, spans.ts, meter.ts, lib.ts
src/         React frontend, plain CSS, no UI kit
fixtures/    Recorded proposal
migrations/  Numbered D1 migrations
e2e/         Playwright journey and screenshots
docs/API.md  Endpoint contract
```

## Assets

| Asset | Origin | License | Size |
|---|---|---|---|
| Atkinson Hyperlegible Next, Latin subset, weights 300, 400, 600, 700 | `@fontsource/atkinson-hyperlegible-next` 5.3.0 (Braille Institute) | SIL OFL 1.1, `public/fonts/OFL.txt` | about 12 KB each |
| Atkinson Hyperlegible Mono, Latin subset, weights 400, 600 | `@fontsource/atkinson-hyperlegible-mono` 5.3.0 | SIL OFL 1.1 | about 10 KB each |
| `public/favicon.svg`, `public/chevron.svg` | Drawn for this project | Project | under 1 KB |

The app makes no third-party requests.
