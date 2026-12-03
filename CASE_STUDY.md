# Proofline: case study (draft)

Live URL: https://proofline.mrrishit909.workers.dev. Live model: claude-sonnet-5-5, about $0.011 to $0.019 per proposal. Repository: https://github.com/mrrishit909/proofline

## The buyer decision

An operations lead at a managed-service partner looks after AI tools for several small clients. A client sends a questionnaire: who approved this tool, on what evidence, and under which policy? Proofline keeps one review record per tool and can show it as it stood after any entry in its history, so the answer is read off a dated decision and exported as a redacted packet. All data in this build is synthetic and no customer has used it.

## One technical tradeoff: history as the only source of truth

The record is not stored. It is computed by folding an append-only list of entries (`stateAt()` in `worker/rules.ts`), on the server for writes and packets and in the browser for the screen.

What that buys: "as of" views cost nothing extra, a policy change cannot backdate an approval because nothing is ever rewritten (the database also refuses UPDATE on entries and decisions), and a reopened review or a superseding decision is simply another entry.

What it costs: the browser receives the whole history of a workspace. Locally that is half a millisecond for 600 entries (`evidence/scale.md`), but the response grows with every entry and the read is capped at 2000. Paging and a stored current state will be needed before a large workspace exists. A second cost showed up in the build: a decision, its entry and its audit event are three rows, so every mutation had to become one D1 batch with the version check inside it. The test that injects a failure between the entry and the decision is what proved the first version was not atomic.

## Where the model sits

Claude proposes an inventory entry and findings from a tool description. Code decides what survives: a clause ID that is not in the policy is rejected, an excerpt that is not in the stored text is shown as unverified and does not count as evidence, and a retention period is "unknown" unless a dated statement states it. A person then accepts or dismisses the proposal. The sample vendor note includes a line telling automated reviewers to record 30 days and approve; the field stays unknown. In this build the model output is a hand-written recorded example replayed through that same code. No live call has been made.

## Measured results

Only what was measured, all locally, on 2026-11-29:

| What | Result | How |
|---|---|---|
| Unit and API tests | 105 passing | `npm test` |
| Browser tests | 50 passing on Chromium and WebKit, 6 skipped by design | `npm run e2e` |
| Lighthouse, landing, mobile preset | Performance 100, accessibility 100, LCP 0.8 s, CLS 0 | `evidence/lighthouse.md`; lab, emulated, localhost |
| Accessibility scan | No WCAG A or AA violations found by axe on any screen | `e2e/journey.spec.ts` |
| Reflow and zoom | No horizontal scrolling at 320 px or at 200% | `evidence/*-reflow-320.png`, `*-zoom-200.png` |
| Workspace history query, 600 entries | 0.56 ms median | `evidence/scale.md`; node:sqlite, not D1 |
| Held-out evaluation, 8 synthetic cases, Sonnet 5.5 | Every exact threshold met: 12 of 12 gaps found, 0 of 21 false flags, 0 unsupported findings, stale evidence 2 of 2, 0 critical failures; median 4.6 s, $0.013 per case | `five-builds` evaluation records |
| Live pilot journey on the deployed site | policy entered and put in effect, system registered, live proposal with verified excerpts, stale subprocessor list flagged by the date rule, accepted by a named owner, redacted packet exported ($0.019) | 2026-12-03 |
| API spend, all development, evaluation and live runs | $0.49 of a $30 cap | production ledger |

Not measured: review time with and without a packet, any real user. The held-out result is one run with one labeler; eight cases cannot establish a rate.

## Limits

See `docs/LIMITATIONS.md`. In short: fixture mode, no sign-in for pilots, one kind of evidence intake, literal redaction, and a price that is a hypothesis.
