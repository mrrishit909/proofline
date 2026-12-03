#!/usr/bin/env bash
# First deploy and redeploy of Proofline to Cloudflare Workers with D1. Safe to run again.
# It never prints a secret value. It makes no call to the Anthropic API and sets no API key.
# Usage: scripts/deploy.sh        (needs: npx wrangler login, done once by a person)
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=proofline

say() { printf '\n== %s\n' "$1"; }

say "Checking the Cloudflare login"
if ! WHO=$(npx wrangler whoami 2>&1) || grep -qi "not authenticated" <<<"$WHO"; then
  echo "Not logged in to Cloudflare. Run: npx wrangler login" >&2
  exit 1
fi

say "Finding or creating the D1 database"
db_id() { npx wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s).find(x=>x.name===process.argv[1]);process.stdout.write(d?d.uuid:"")})' "$NAME"; }
ID=$(db_id)
if [ -z "$ID" ]; then
  npx wrangler d1 create "$NAME" >/dev/null
  ID=$(db_id)
fi
[ -n "$ID" ] || { echo "Could not find or create the D1 database." >&2; exit 1; }
echo "database: $NAME ($ID)"
# Write the id into wrangler.jsonc. A database id is not a secret.
node -e 'const fs=require("fs"),f="wrangler.jsonc",s=fs.readFileSync(f,"utf8"),o=s.replace(/"database_id":\s*"[^"]*"/,`"database_id": "${process.argv[1]}"`);if(o!==s)fs.writeFileSync(f,o)' "$ID"

say "Typecheck, unit tests, build"
npm run typecheck
npm test
npm run build

say "Applying migrations to the remote database"
CI=true npx wrangler d1 migrations apply "$NAME" --remote

say "Deploying the Worker"
OUT=$(npx wrangler deploy 2>&1) || { echo "$OUT" >&2; exit 1; }
URL=$(grep -Eo 'https://[A-Za-z0-9.-]+\.workers\.dev' <<<"$OUT" | head -1)
[ -n "$URL" ] || { echo "Deployed, but no workers.dev URL was found in the output." >&2; exit 1; }
echo "url: $URL"

say "Session secret"
if npx wrangler secret list --format json 2>/dev/null | grep -q '"SESSION_SECRET"'; then
  echo "SESSION_SECRET is already set; left as it is."
else
  # Generated here and piped straight to wrangler: it is never echoed, logged or written to disk.
  openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET >/dev/null
  sleep 30 # a new secret is a new version: let it reach every edge before the route checks
  echo "SESSION_SECRET was generated and set."
fi

say "Checking the deployed site"
sleep 5
FAIL=0
check() { # path, expected status
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$URL$1")
  printf '%s %s (expected %s)\n' "$CODE" "$1" "$2"
  [ "$CODE" = "$2" ] || FAIL=1
}
check / 200
check "/workspace?entry=25" 200
check /no-such-page 404
check /api/session 401
[ "$FAIL" = 0 ] || { echo "One or more checks did not return the expected status." >&2; exit 1; }
if npx wrangler secret list 2>/dev/null | grep -q '"ANTHROPIC_API_KEY"'; then echo "Deployed. ANTHROPIC_API_KEY is set (value not shown): pilot workspaces run live; the public sample stays recorded."; else echo "Deployed. ANTHROPIC_API_KEY is not set: everything runs in recorded mode."; fi
