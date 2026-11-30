# Local scale note

Measured on 2026-11-29 with `node scripts/scale.mjs` (Node v24.21.0, node:sqlite, in-memory database built from `migrations/`, Apple silicon laptop). **Local and synthetic.** Nothing here touched Cloudflare, D1 or any network. D1 adds network and its own limits on top of these figures; treat them as a floor, not a forecast.

## Data

40 workspaces, 2000 systems, 24000 history entries, 2000 decisions, seeded in 85 ms. Each workspace holds 50 systems and 600 entries.

## The three most common queries (200 runs each)

| Query | Rows | Median ms | p95 ms | Plan |
|---|---:|---:|---:|---|
| Workspace history (GET /api/workspace) | 600 | 0.569 | 0.626 | `SEARCH entries USING INDEX sqlite_autoindex_entries_1 (workspace_id=?)` |
| One record's history (every mutation) | 12 | 0.01 | 0.013 | `SEARCH entries USING INDEX entries_system (workspace_id=? AND system_id=?)` |
| One record's decisions (approval) | 1 | 0.001 | 0.001 | `SEARCH decisions USING INDEX decisions_system (workspace_id=? AND system_id=?)` |

The per-record query was first written as `system_id = ?2 OR ?2 IS NULL`, which made SQLite walk the whole workspace through the primary key (0.044 ms median for 600 entries). Splitting it into two statements lets it use `entries_system`; that is the figure above. The change is in `worker/domain.ts` (`entriesOf`).

## First bottleneck

`GET /api/workspace` returns the whole history of a workspace (capped at 2000 entries) and the browser folds it. At 600 entries the query is about half a millisecond locally, but the response grows with every entry, and D1's free tier allows 10 ms of Worker CPU per request, which JSON encoding of a few thousand rows will reach before the query does. The first change at scale is to page the history by `seq` and send a folded current state per system. Past 2000 entries in one workspace the cap would silently hide the oldest entries, so that paging is needed before any workspace gets there.

## Contribution per paying workspace

Prices from `worker/meter.ts` (checked 2026-11-29): claude-haiku-5-5 at 100 nano-USD per input token and 500 per output token, that is 0.10 and 0.50 USD per million.

**Assumptions, not measurements** (no live call has been made):
- one AI read of a tool description is about 1,500 input tokens (system prompt, a 20-clause policy, a one-page note) and 1,000 output tokens;
- the worst case the ledger reserves is the same input with the full 4,000-token output allowance;
- Workers and D1 stay inside the free tier at this size, so hosting is counted as 0;
- price is the untested hypothesis of 49 USD per client workspace per month;
- support time, payment fees and tax are not counted.

| Usage | AI reads per month | Typical AI cost | Worst-case AI cost | Left of 49 USD |
|---|---:|---:|---:|---:|
| Light | 5 | 0.003 USD | 0.011 USD | 48.99 USD |
| Heavy (the included limit) | 40 | 0.026 USD | 0.086 USD | 48.91 to 48.97 USD |

Arithmetic: typical read = 1,500 x 100 + 1,000 x 500 = 650,000 nano-USD = 0.00065 USD. Worst case = 1,500 x 100 + 4,000 x 500 = 2,150,000 nano-USD = 0.00215 USD. At these prices the model is not what a workspace costs; a person's support time is, and that is not measured here.
