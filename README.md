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
| `npm run walkthrough` | Rebuilds `walkthrough/standalone.html` from `src/walkthrough/` |
| `node scripts/export-example.mjs` | Against a running local server: runs the demo journey and saves the packet to `examples/` |
| `node scripts/scale.mjs` | Local timing of the common queries on synthetic records |
| `scripts/deploy.sh` | First deploy and redeploy to Cloudflare. Not yet run |

## What is fixture and what is live

| Part | In this build |
|---|---|
| Organizations, people, systems, policy pack, 32 history entries | Fixture. Hand-written in `worker/sample.ts`, ported from the approved prototype. |
| "AI-suggested" entries in the seeded history | Fixture. Written by hand; no model produced them. The workspace says so. |
| The proposal for a newly registered system | Recorded. `fixtures/recorded-proposal.json` was written by hand in the model's output format and is replayed through the real review code. It includes a missing retention period, an excerpt that is not in the note, a clause ID that does not exist, clauses left unassessed and a line addressed to automated reviewers. It only matches the sample vendor note, unchanged; other text fails with "no recording". |
| Excerpt verification, known/inferred/unknown rules, clause ID check | Real. `worker/propose.ts` and `worker/spans.ts`, on every proposal. |
| Due dates, permissions, effective policy version, re-evaluation, staleness, supersession, the as-of fold, redaction | Real. `worker/rules.ts`, unit tested. |
| Append-only history, optimistic concurrency, audit log, immutable packets | Real, in `worker/domain.ts` and D1 (triggers in `migrations/0002_domain.sql`). |
| Claude API call | Written, not exercised. `worker/meter.ts` is the only module that calls the SDK. It runs only for a pilot workspace with `ANTHROPIC_API_KEY` set. No call has been made and nothing has been spent. |
| Evidence intake | Only a dated retention statement can be filed from the interface. |
| Incidents, exceptions | Real. An owner or reviewer files an incident with a dated follow-up; only a reviewer closes the finding. An owner requests a dated exception; a reviewer's decision grants it. |
| Review inbox, Clients report and CSV | Real. Computed by `inboxItems()` and `clientReport()` in `worker/rules.ts`. |
| Pricing | A stated hypothesis, not on sale. The pilot form stores requests privately in D1; nothing reads them back. |
| Workspace settings | Real. A reviewer sets the time zone that dates new entries. |
| Walkthrough | `/walkthrough` and `walkthrough/standalone.html`: one record read as it stood, with synthetic data, no sign-in and no API call. |
| Pilot workspaces | Real. `scripts/create-pilot.mjs` creates an empty workspace with an invite code; the owner signs in at `/login`, enters a policy, registers a system, pastes dated evidence and runs the live proposal. Tested with a mocked SDK. See `docs/DEPLOYMENT.md`. |
| File upload | Not built. Evidence is pasted text. |
| Deployment | Not done. `scripts/deploy.sh` is written and has not been run. |
| CI | `.github/workflows/ci.yml`: typecheck, unit tests, build, Chromium journey. Fixtures only, no secrets. Not yet run on GitHub: nothing has been pushed. |

To enable live mode later: create a pilot workspace and sign-in path, set `ANTHROPIC_API_KEY` and `SESSION_SECRET` with `wrangler secret put`, confirm the model IDs and prices in `worker/meter.ts`, and run one smoke call inside the smoke budget. The public demo stays recorded either way.

## Known limits

- Days and times are those of the workspace's stated time zone (the sample: America/New_York), not the visitor's. A reviewer can change it in Settings; earlier entries keep their dates.
- The proposal job's own bookkeeping (job row, proposal row) is not in one transaction; every write of history is.
- One incident can be open per record at a time.
- The full list is in `docs/LIMITATIONS.md`.
- The workspace loads its whole history in one request (capped at 2000 entries).
- Redaction is literal: member names and lines with an email address or phone number. A person named in free text who is not a member, on a line without contact details, is not caught.
- A record marked for re-evaluation can only be answered with a newer retention statement.
- The phone record view hides the "After entry N" sentence so the decision fits the first screen.
- Screen readers, real devices and 200% zoom have not been checked. WebKit was checked through Playwright, not Safari itself.

## Claude Code skill

The repository is also a Claude Code plugin with one skill, `review-policy-evidence`: given a tool description, a policy with clause IDs and evidence texts, it lists each finding with its clause ID and a verbatim excerpt and marks every inventory field known, inferred or unknown. It needs no API key and does not call the product.

```
/plugin marketplace add mrrishit909/proofline
/plugin install proofline --marketplace mrrishit909/proofline
/review-policy-evidence examples/review-policy-evidence/input.md
```

Inside a clone the skill is available without installing (`.claude/skills/review-policy-evidence/SKILL.md`). The manifest passes `claude plugin validate .`; the marketplace install has not been tried.

## More documents

`docs/ARCHITECTURE.md`, `docs/API.md`, `docs/DATA_SOURCES.md`, `docs/TESTING.md`, `docs/LIMITATIONS.md`, `docs/DEPLOYMENT.md`, `docs/VISUAL_DESIGN.md`, `docs/MOTION_SYSTEM.md`, `CASE_STUDY.md`, `evidence/lighthouse.md`, `evidence/scale.md`, `walkthrough/ARTIFACT_PROMPT.md`. Example output: `examples/redacted-packet-PL-0027.json`.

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
