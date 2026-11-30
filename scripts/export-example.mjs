// Runs the demo journey through the API of a local server and saves the redacted packet it produces.
// Usage: npm run preview in one terminal, then: node scripts/export-example.mjs [http://localhost:8790]
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const base = process.argv[2] ?? "http://localhost:8790";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) { console.error("refuses anything but a local server"); process.exit(1); }
let cookie = "";
const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
};
const as = (member_id) => call("POST", "/api/demo/actor", { member_id });
const version = async (id) => (await call("GET", "/api/workspace")).systems.find((s) => s.id === id).version;

await call("POST", "/api/demo/start", {});
const ws = await call("GET", "/api/workspace");
await as("m-tobias");
const { system } = await call("POST", "/api/systems", { idempotency_key: randomUUID(), ...ws.sample_registration });
const { job } = await call("POST", `/api/systems/${system.id}/proposal`, { idempotency_key: randomUUID() });
for (let i = 0; i < 50 && (await call("GET", `/api/jobs/${job.id}`)).job.status !== "reviewable"; i++) await new Promise((r) => setTimeout(r, 200));
await call("POST", `/api/proposals/${job.id}/accept`, { version: await version(system.id) });
await call("POST", `/api/systems/${system.id}/evidence`, { version: await version(system.id), kind: "retention_statement", period: "90 days", statement_date: "2026-11-26", source: "vendor email" });
await as("m-imogen");
const { seq } = await call("POST", `/api/systems/${system.id}/decision`, { version: await version(system.id) });
await call("POST", "/api/policy/4/effect", {});
const key = randomUUID();
await call("POST", "/api/exports", { idempotency_key: key, system_id: system.id, as_of_seq: seq });
const text = await call("GET", `/api/exports/${key}/json`);
const out = new URL("../examples/redacted-packet-PL-0027.json", import.meta.url);
writeFileSync(out, typeof text === "string" ? text : JSON.stringify(text, null, 2));
console.log(`examples/redacted-packet-PL-0027.json written (as of entry ${seq}, after policy v4 took effect)`);
