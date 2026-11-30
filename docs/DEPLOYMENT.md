# Deployment

Not yet deployed. `scripts/deploy.sh` is the intended path; it has not been run.

## First deploy

1. A person runs `npx wrangler login` once. The script refuses to continue without it.
2. `scripts/deploy.sh`. It finds or creates the D1 database `proofline`, writes its id into `wrangler.jsonc`, runs typecheck, tests and build, applies `migrations/` to the remote database, deploys the Worker, sets `SESSION_SECRET` if it is absent (generated and piped, never printed), then requests `/`, `/workspace?entry=25`, `/no-such-page` (expects 404) and `/api/session` (expects 401) and prints the status codes.
3. Commit the changed `database_id` in `wrangler.jsonc`. It is an identifier, not a secret.

## Redeploy

Run `scripts/deploy.sh` again. Every step is idempotent: the database is found, migrations already applied are skipped, the secret is left alone.

## Secrets (names only)

| Name | Needed | Purpose |
|---|---|---|
| `SESSION_SECRET` | always | Signs the session cookie and keys the visitor hash |
| `ANTHROPIC_API_KEY` | only for live proposals in pilot workspaces | Never set by the script. Set with `wrangler secret put` when a live stage is approved |
| `ADMIN_TOKEN` | optional | Opens `GET /api/admin/ledger` to the operator |
| `CLAUDE_MODEL` | optional variable | Overrides the default model |

Local runs read `.dev.vars`, which is git-ignored. No secret belongs in the repository, the shell environment of a Claude Code session, or `wrangler.jsonc`.

## Rollback

- **Code.** `npx wrangler deployments list`, then `npx wrangler rollback <version-id>`. The previous Worker version serves again at once. Rolling code back across migrations 0001 to 0004 is safe: they only add tables and columns, which older code ignores.
- **Data.** Migrations are additive (new tables, new columns with defaults); none rewrites or drops data, so rolling code back does not require undoing them. If a migration must be undone, restore the database: D1 Time Travel, `npx wrangler d1 time-travel restore proofline --timestamp <ISO time before the migration>`. Take the timestamp before applying a migration to production, and apply every migration to a disposable database first.
- Never edit an applied migration; add a new numbered file.

## Data deletion and retention

- **Demo workspaces** expire after 24 hours and are deleted when the next visitor starts a sample (`wipeWorkspace`). Reset deletes and reseeds one workspace.
- **A pilot customer** who asks for deletion: there is no button yet. The operator deletes the workspace by id; every table carries `workspace_id`. The statement list is the `WS_TABLES` array in `worker/domain.ts`, followed by `DELETE FROM workspaces WHERE id = ?`. Run it with `npx wrangler d1 execute proofline --remote`. The append-only triggers block UPDATE, not DELETE.
- **Pilot-interest rows** hold an email address, an organisation, an optional note, a time and a keyed hash of the network address. Delete by address: `DELETE FROM pilot_interest WHERE email = ?`.
- **Retention.** No automatic retention period is implemented for pilot workspaces or pilot-interest rows. Agree one with each pilot customer in writing before they enter real records, and note that D1 Time Travel keeps restorable history for a period set by the plan.
- **Ledger rows** hold run ids, token counts and costs, no document text.
