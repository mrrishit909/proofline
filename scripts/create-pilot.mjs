// Creates an EMPTY pilot workspace: one client organization and one owner, and prints the invite code ONCE.
// Only the SHA-256 hash of the code is stored. A second person (a reviewer) is optional.
// Usage: node scripts/create-pilot.mjs "Workspace name" "Client organization" "Owner name" [--reviewer "Reviewer name"] [--time-zone Europe/London] [--remote]
// Local D1 by default. --remote writes to the deployed database and needs wrangler to be signed in.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const args = process.argv.slice(2), remote = args.includes("--remote");
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const reviewer = opt("--reviewer"), tz = opt("--time-zone") ?? "UTC";
const positional = args.filter((a, i) => !a.startsWith("--") && !["--reviewer", "--time-zone"].includes(args[i - 1]));
const [name, org, owner] = positional;
if (!name || !org || !owner) { console.error('usage: node scripts/create-pilot.mjs "Workspace name" "Client organization" "Owner name" [--reviewer "Reviewer name"] [--time-zone Europe/London] [--remote]'); process.exit(1); }
try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { console.error(`"${tz}" is not a time zone this machine knows. Use an IANA name such as Europe/London.`); process.exit(1); }

const q = (s) => `'${String(s).slice(0, 200).replace(/'/g, "''")}'`;   // SQL string literal
const id = (p) => `${p}_${randomBytes(6).toString("hex")}`;
const ws = id("pilot"), orgId = id("org"), now = new Date().toISOString();
const people = [{ name: owner, role: "owner", org: orgId, title: "Owner" }, ...(reviewer ? [{ name: reviewer, role: "reviewer", org: null, title: "Reviewer" }] : [])]
  .map((p) => { const code = randomBytes(18).toString("base64url"); return { ...p, id: id("m"), code, hash: createHash("sha256").update(code).digest("hex") }; });   // 144 bits each
const sql = `INSERT INTO workspaces (id, name, kind, created_at, expires_at, time_zone) VALUES (${q(ws)}, ${q(name)}, 'pilot', ${q(now)}, NULL, ${q(tz)});
INSERT INTO organizations (workspace_id, id, name) VALUES (${q(ws)}, ${q(orgId)}, ${q(org)});
${people.map((p) => `INSERT INTO members (workspace_id, id, display_name, role, org_id, title, invite_hash) VALUES (${q(ws)}, ${q(p.id)}, ${q(p.name)}, ${q(p.role)}, ${p.org ? q(p.org) : "NULL"}, ${q(p.title)}, ${q(p.hash)});`).join("\n")}`;
try {
  // PROOFLINE_PERSIST points a local run at a specific wrangler state directory.
  const where = remote ? ["--remote"] : ["--local", ...(process.env.PROOFLINE_PERSIST ? ["--persist-to", process.env.PROOFLINE_PERSIST] : [])];
  execFileSync("npx", ["wrangler", "d1", "execute", "proofline", ...where, "--yes", "--command", sql], { stdio: ["ignore", "pipe", "pipe"] });
} catch (e) { console.error("wrangler d1 execute failed:\n" + (e.stderr?.toString() || e.message)); process.exit(1); }
console.log(`Pilot workspace created in the ${remote ? "REMOTE" : "local"} database. It is empty: no sample data.
  Workspace ID: ${ws}
  Time zone:    ${tz}
${people.map((p) => `  ${(p.role === "owner" ? "Owner" : "Reviewer").padEnd(13)} ${p.name}\n  Invite code:  ${p.code}`).join("\n")}
Each invite code is shown only now. Send the workspace ID and the code to that person; they sign in at /login.`);
