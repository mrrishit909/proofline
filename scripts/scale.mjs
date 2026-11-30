// Local scale check. Builds an in-memory SQLite database from the migrations, fills it with synthetic records and
// times the three most common queries. Touches no server and no network. Run: node scripts/scale.mjs
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
const db = new DatabaseSync(":memory:");
const dir = new URL("../migrations/", import.meta.url);
for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));

const WORKSPACES = 40, SYSTEMS = 50, ENTRIES_PER_SYSTEM = 12;        // 40 x 50 x 12 = 24,000 entries, 2,000 systems
const insE = db.prepare("INSERT INTO entries (workspace_id, seq, system_id, entry_date, title, actor_id, origin, policy_version, status, changes, evidence, decision_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
const insS = db.prepare("INSERT INTO systems (workspace_id, id, record_no, org_id, name, owner_id, created_at) VALUES (?,?,?,?,?,?,?)");
const insD = db.prepare("INSERT INTO decisions (workspace_id, id, system_id, entry_seq, kind, decided_by, owner_name, scope, policy_version, policy_effective_date, decided_date, review_due_date) VALUES (?,?,?,?,'Approved','m-r','Owner','Scope',3,'2026-09-01','2026-10-14','2027-10-14')");
const t0 = performance.now();
db.exec("BEGIN");
for (let w = 0; w < WORKSPACES; w++) {
  const ws = `ws-${w}`;
  db.prepare("INSERT INTO workspaces (id, name, kind, created_at) VALUES (?, 'Synthetic', 'pilot', '2026-11-29')").run(ws);
  let seq = 0;
  for (let e = 0; e < ENTRIES_PER_SYSTEM; e++) for (let s = 0; s < SYSTEMS; s++) {
    const sys = `sys-${s}`;
    if (e === 0) insS.run(ws, sys, `PL-${String(s + 1).padStart(4, "0")}`, `org-${s % 5}`, `Synthetic system ${s}`, "m-o", "2026-01-01");
    seq++;
    const decided = e === ENTRIES_PER_SYSTEM - 1;
    insE.run(ws, seq, sys, "2026-06-01", `Synthetic entry ${e} for system ${s}`, "m-o", "human", 3, decided ? "Approved" : "Registered",
      JSON.stringify({ retention: ["90 days, per vendor statement", "known"] }), JSON.stringify(["RET-02", "VEN-01"]), decided ? `dec-${s}` : null, "2026-06-01T12:00:00.000Z");
    if (decided) insD.run(ws, `dec-${s}`, sys, seq);
  }
}
db.exec("COMMIT");
const seedMs = performance.now() - t0;

function time(name, sql, params, runs = 200) {
  const st = db.prepare(sql), plan = db.prepare("EXPLAIN QUERY PLAN " + sql).all(...params).map((r) => r.detail).join("; ");
  const samples = [];
  let rows = 0;
  for (let i = 0; i < runs; i++) { const t = performance.now(); rows = st.all(...params).length; samples.push(performance.now() - t); }
  samples.sort((a, b) => a - b);
  return { name, rows, median_ms: +samples[Math.floor(runs / 2)].toFixed(3), p95_ms: +samples[Math.floor(runs * 0.95)].toFixed(3), plan };
}
const out = [
  time("Workspace history (GET /api/workspace)", "SELECT seq, system_id, entry_date, entry_time, title, actor_id, origin, policy_version, status, changes, evidence, opens, answers, closes, evidence_id, decision_id FROM entries WHERE workspace_id = ? ORDER BY seq LIMIT 2000", ["ws-20"]),
  time("One record's history (every mutation)", "SELECT seq, system_id, entry_date, title, status, changes, evidence, opens, answers, closes, decision_id FROM entries WHERE workspace_id = ? AND system_id = ? ORDER BY seq", ["ws-20", "sys-25"]),
  time("One record's decisions (approval)", "SELECT id, entry_seq, policy_version, review_due_date FROM decisions WHERE workspace_id = ? AND system_id = ?", ["ws-20", "sys-25"]),
];
const counts = Object.fromEntries(["workspaces", "systems", "entries", "decisions"].map((t) => [t, db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
console.log(JSON.stringify({ node: process.version, counts, seed_ms: Math.round(seedMs), queries: out }, null, 2));
