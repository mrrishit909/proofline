# Data sources and assets

Nothing here comes from a real organization, person or product. No external data is fetched at build time or at run time.

## Fixtures

| File | What it is | Origin | License | Size |
|---|---|---|---|---:|
| `worker/sample.ts` | 4 client organizations, 7 people, 8 AI systems, a 20-clause policy in 4 versions, 32 history entries, 8 evidence texts | Written by hand for this project, ported from the design prototype. All names invented | Project | 25 KB |
| `fixtures/recorded-proposal.json` | A vendor note and a model output in the `propose-v3` shape | Written by hand on 2026-11-29. No model produced it | Project | 5 KB |
| `examples/review-policy-evidence/input.md`, `expected-output.md` | Input and expected shape for a policy evidence review | Generated from the two files above; expected output written by hand | Project | 5 KB |
| `examples/redacted-packet-PL-0027.json` | The packet the demo journey exports | Produced by `scripts/export-example.mjs` against a local server | Project | 14 KB |
| `walkthrough/standalone.html` | The walkthrough as one file | Built by `scripts/build-walkthrough.mjs` from `src/walkthrough/` | Project | 15 KB |

## Fonts

| File | Origin | License | Attribution | Size |
|---|---|---|---|---:|
| `public/fonts/atkinson-hyperlegible-next-latin-{300,400,600,700}-normal.woff2` | `@fontsource/atkinson-hyperlegible-next` 5.3.0, Latin subset, unmodified | SIL Open Font License 1.1 | Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors | 12 to 13 KB each |
| `public/fonts/atkinson-hyperlegible-mono-latin-{400,600}-normal.woff2` | `@fontsource/atkinson-hyperlegible-mono` 5.3.0, Latin subset, unmodified | SIL Open Font License 1.1 | The Atkinson Hyperlegible Mono Project Authors | 10 KB each |
| `public/fonts/OFL.txt` | License texts from both packages | | | 9 KB |

## Images

| File | Origin | License | Size |
|---|---|---|---:|
| `public/favicon.svg`, `public/chevron.svg` | Drawn for this project | Project | under 1 KB |
| `public/og.svg` | Drawn for this project | Project | 1 KB |
| `public/og.png` | `public/og.svg` rendered by `scripts/og.mjs` (1200x630, system font) | Project | 39 KB |

There are no photographs, logos, icons from a library or stock assets.

## Copied code

`worker/meter.ts`, `worker/lib.ts`, `worker/spans.ts`, `worker/core.test.ts` and `migrations/0001_ledger.sql` are copies from the sibling project bidpilot by the same author; the first line of each names the commit.

## Prices

The token prices in `worker/meter.ts` were read from the provider's pricing page on 2026-11-29 by the bidpilot build and are refused as stale after 45 days.
