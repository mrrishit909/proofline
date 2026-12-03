# Limitations

Stated plainly. The site is deployed and pilot workspaces call the Claude API (claude-sonnet-5-5) through a metered route; the public sample is always recorded. All data is synthetic and there are no customers. Sections below written for the fixture build still describe the sample.

## Fixture only

- Every organization, person, system, policy clause and history entry is invented (`worker/sample.ts`).
- The "AI-suggested" entries in the seeded history were written by hand.
- The proposal shown after registering a system is a recorded example written by hand. It matches only the sample vendor note, unchanged. Any other text ends with "no recording".
- No evaluation of model quality exists: no labeled corpus, no measured rate of missed gaps or unsupported findings, no measured review time.

## Written but never exercised

- The live path through `worker/meter.ts` (token counting, reservation, settlement) is typechecked and its ledger arithmetic is unit tested, but no request has been sent. Token counts in `evidence/scale.md` are assumptions.
- `scripts/deploy.sh` has been syntax-checked only.
- The CI workflow has not run on GitHub.
- The Claude Code plugin manifest passes `claude plugin validate`; installing it from the marketplace has not been tried.

## Pilot path

- A pilot workspace is created by the operator with `scripts/create-pilot.mjs` and entered with an invite code. There is no self-serve sign-up, no password reset, no way to add or remove people from the interface, and a lost invite code cannot be recovered.
- A one-person pilot (an owner and no reviewer) can enter the policy, register systems, file evidence, run and accept a proposal, and export. It cannot approve: a decision needs a reviewer who is not the owner. Create the workspace with `--reviewer` to get a second invite code.
- Evidence is pasted text only, up to 12,000 characters a document. No file upload, no PDF.
- The policy editor replaces the whole draft on each save and has no diff view. A clause's date requirement written only in words is not checked by code.
- The live path has been tested with a mocked SDK only in this repository; whether it has run against the real API is recorded in the coordinator's notes, not here.
- Deleting a pilot workspace is a list of SQL statements run by the operator (`docs/DEPLOYMENT.md`).

## Missing

- File upload; evidence intake of anything but text.
- Editing a policy in the sample workspace: version 4 is seeded as a draft there and the editor is for pilot workspaces.
- Paging of the history: a workspace is read whole and capped at 2000 entries.
- More than one open incident per record.
- Deleting a single customer's data from the interface (see `docs/DEPLOYMENT.md` for the manual path).
- Email, notifications, billing. The price is a hypothesis and nothing is on sale.

## Known weak points

- A proposal reads whole documents newest first up to 24,000 characters. Anything beyond that is named as left out, not summarized.
- On acceptance, clauses assessed as missing evidence do not each open a finding (a new record would open a dozen). They show as not evidenced in the policy index. Only gaps, contradictions, stale evidence, and missing evidence for a clause tied to an unknown field open one.
- A date requirement written only in a clause's words (for example "dated after this version took effect") is not checked by code. The model may flag it as stale evidence; the finding is then shown as the model's reading, opened for a person, and never counted as satisfied. Only an age limit stored with the clause is checked by the date rule.
- A retention period quoted from a document that prints its own date still needs the date typed in when the document is filed, if the policy's retention clause asks for a dated statement. Code does not read dates out of document text.
- A clause the evidence is silent on is listed as missing evidence in the proposal but opens a finding only when the policy maps it to an unknown field.
- If the model marks a vendor "inferred" while also calling the supplier clause satisfied, the vendor is discarded and, where the policy maps that clause to the vendor field, the clause is shown as missing evidence. The value the document states has to be entered by a person.
- Redaction is literal: member names who are not reviewers, and any line with an email address or phone number. A person named in free text who is not a member, on a line without contact details, is not caught.
- Changing the workspace time zone affects new entries only; there is no warning that earlier days were recorded under another zone.
- The proposal job's own rows (job, proposal) are not written in one transaction. Every write of history is.
- The per-visitor cap on pilot requests keys on the `CF-Connecting-IP` header; locally every visitor is "unknown" and shares one allowance.
- The social image is referenced by a relative URL; some link previewers need an absolute one, which can only be set after a deploy.
- On phones the record view hides the "After entry N" sentence so the decision fits the first screen.

## Not verified

Screen readers, real Safari, real devices, browser text-only zoom, print output on paper, behaviour on D1 itself (tests use node:sqlite and local D1), performance from a deployed origin.
