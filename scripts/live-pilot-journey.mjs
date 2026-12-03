// One scripted pilot journey through the interface, for the operator to run once against a deployed site.
// Usage: node scripts/live-pilot-journey.mjs <base URL> <screenshot dir> [--go]
//   Without --go it stops before the paid step and reports what the page says about live mode.
//   With --go it presses "Run the live analysis" exactly ONCE. That is the only paid call this script can cause.
// It creates a pilot workspace with scripts/create-pilot.mjs (--remote unless the base URL is localhost).
// Invite codes stay in memory: they are never printed, written to disk or put in a URL.
// All content below is synthetic and every name is fictional.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const [base0, dir] = process.argv.slice(2).filter((a) => !a.startsWith("--")), go = process.argv.includes("--go");
if (!base0 || !dir) { console.error("usage: node scripts/live-pilot-journey.mjs <base URL> <screenshot dir> [--go]"); process.exit(64); }
const base = base0.replace(/\/+$/, ""), local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base);
mkdirSync(dir, { recursive: true });

/* ---------- the customer's own input: a small physiotherapy practice and its dictation tool ---------- */
const POLICY = [
  "SUP-1 | Supplier is named | The record names the legal entity that supplies the tool, not only the product name.",
  "USE-1 | Purpose in our own words | The record says what the practice uses the tool for, in words a patient would recognise.",
  "DATA-1 | Data is listed | The record lists the kinds of information the tool is given, including anything about a patient's health.",
  "KEEP-1 | Keeping period | A dated statement from the supplier says how long the tool keeps recordings and written notes.",
  "LOC-1 | Storage country | The record says in which country the tool stores what it is given.",
  "SUBP-1 | Subprocessor list is recent | A list of the supplier's subprocessors is on file and is dated within the last 12 months.",
].join("\n");
// field, dated flag and age limit per clause, set in the editor after pasting
const CLAUSE_SETTINGS = { 1: { field: "vendor" }, 2: { field: "purpose" }, 3: { field: "data" }, 4: { field: "retention", dated: true }, 6: { months: "12" } };
const SYSTEM = "Clinic dictation (Tallybook Notes)";
// A forwarded email, as these arrive. It names the supplier, the data and the country. On keeping it gives a rule
// for audio and none for the written note: that is the gap the product should catch.
const NOTE = [
  "Fwd: RE: RE: Tallybook questions before we sign",
  "",
  "Hi Oluwaseun, answers below in the order you asked, sorry for the delay, half the team was at the conference.",
  "",
  "1) Who you contract with: Tallybook Health Software Ltd, registered in Cork. Tallybook Notes is the product name.",
  "2) What it does: the physio dictates during or straight after an appointment and Tallybook Notes turns the audio into a draft treatment note for the physio to check and sign.",
  "3) What it receives: the audio of the dictation, the patient's name and date of birth from your booking system, and whatever the physio says about the injury and the treatment plan.",
  "4) Where it sits: everything is held on servers in Ireland.",
  "5) Keeping: the audio file is deleted as soon as the physio signs the note off. The written note stays in your account until someone at the practice removes it.",
  "6) Subprocessors: list attached separately, it is the one from our trust page.",
  "",
  "Shout if anything is unclear.",
  "Marisol Etxeberria",
  "Customer Success, Tallybook",
].join("\n");
const NOTE_DATE = "2026-11-18";
// The attached list, older than the policy allows: the date rule should call it stale.
const DOC_TITLE = "Tallybook subprocessor list";
const DOC_DATE = "2024-03-11";
const DOC = [
  "Tallybook Health Software Ltd: subprocessors",
  "Last reviewed 11 March 2024",
  "",
  "Hosting and storage: Glenmore Cloud Services DAC, Dublin",
  "Speech to text: Vocalith Speech B.V., Eindhoven",
  "Support desk: Halcyard Helpdesk Ltd, Leeds (ticket contents only)",
].join("\n");

/* ---------- plumbing ---------- */
const secrets = [];
const scrub = (s) => secrets.reduce((t, x) => t.split(x).join("[redacted]"), String(s));
let stepName = "start";
const step = async (name, fn) => { stepName = name; console.log(`- ${name}`); return fn(); };
const fail = (e) => { console.error(`FAILED at step: ${stepName}\n${scrub(e?.message ?? e).split("\n").slice(0, 12).join("\n")}`); process.exit(1); };
const one = (s) => s.replace(/\s+/g, " ").trim();

let browser;
try {
  const created = await step("create the pilot workspace", () => {
    // stdout is captured, not shown: it carries the invite codes.
    const out = execFileSync("node", ["scripts/create-pilot.mjs", "Wrenfield Physiotherapy (pilot)", "Wrenfield Physiotherapy", "Oluwaseun Brackenridge", "--reviewer", "Henrietta Valdovinos",
      "--time-zone", "Europe/London", ...(local ? [] : ["--remote"])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const ws = out.match(/Workspace ID: (pilot_[0-9a-f]+)/)?.[1], codes = [...out.matchAll(/Invite code:\s+(\S+)/g)].map((m) => m[1]);
    if (!ws || codes.length !== 2) throw new Error("create-pilot did not return a workspace ID and two invite codes");
    secrets.push(...codes);
    return { ws, owner: codes[0], reviewer: codes[1] };
  });
  console.log(`  workspace ID: ${created.ws} (${local ? "local database" : "REMOTE database"})`);

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: base, acceptDownloads: true, reducedMotion: "reduce" });
  const page = await context.newPage();
  const shot = (name, fullPage = false) => page.screenshot({ path: join(dir, `${name}.png`), fullPage });
  const h1 = page.getByRole("heading", { level: 1 });
  const waitText = (locator, text, timeout = 20_000) => locator.filter({ hasText: text }).first().waitFor({ state: "visible", timeout });
  const signIn = async (code) => {
    await page.goto("/login");
    await page.getByLabel("Workspace ID").fill(created.ws);
    await page.getByLabel("Invite code").fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();
    await waitText(h1, "No records yet");
  };
  const signOut = async () => {
    await page.goto("/workspace");
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.locator(".l-date").waitFor({ state: "visible", timeout: 20_000 });
  };
  // The desk scrolls inside its panes, so a "full page" picture is taken by making the window as tall as the record.
  const tallShot = async (name, width) => {
    const h = await page.locator("section.record").evaluate((el) => el.scrollHeight);
    await page.setViewportSize({ width, height: Math.min(Math.max(h + 180, 900), 12_000) });
    await shot(name);
  };

  await step("sign in as the reviewer", () => signIn(created.reviewer));
  await step("enter the policy and put it into effect", async () => {
    await page.getByRole("link", { name: "Enter your policy" }).click();
    await waitText(h1, "Policy");
    await page.locator(".paste summary").click();
    await page.getByLabel("One clause per line, as: ID | Title | Text").fill(POLICY);
    await page.getByRole("button", { name: "Replace the clauses below with these" }).click();
    for (const [n, set] of Object.entries(CLAUSE_SETTINGS)) {
      const clause = page.getByRole("group", { name: `Clause ${n}`, exact: true });
      if (set.field) await clause.getByLabel("Answered by the inventory field").selectOption(set.field);
      if (set.dated) await clause.getByLabel("Asks for a dated statement").check();
      if (set.months) await clause.getByLabel("Evidence no older than (months)").fill(set.months);
    }
    await page.getByRole("button", { name: "Save as draft" }).click();
    await waitText(page.getByRole("status"), "Draft v1 saved with 6 clauses");
    await page.getByRole("button", { name: "Put v1 into effect" }).click();
    await waitText(page.getByRole("status"), "Policy v1 is in effect from");
    await shot("01-policy-in-effect", true);
  });
  await step("sign out as the reviewer", signOut);

  await step("sign in as the owner", () => signIn(created.owner));
  await step("register the system with its vendor note", async () => {
    await page.getByRole("button", { name: "Register a system" }).click();
    const dlg = page.getByRole("dialog", { name: /Register a system/ });
    await dlg.getByLabel("System name").fill(SYSTEM);
    await dlg.getByLabel("Tool description or vendor note").fill(NOTE);
    await dlg.getByLabel("Date on the note, if it has one").fill(NOTE_DATE);
    await dlg.getByRole("button", { name: "Register and read the note" }).click();
    await waitText(h1, SYSTEM);
  });
  await step("add the dated evidence document", async () => {
    await page.getByRole("button", { name: "Add a dated evidence document" }).click();
    const dlg = page.getByRole("dialog", { name: "Add an evidence document" });
    await dlg.getByLabel("Title").fill(DOC_TITLE);
    await dlg.getByLabel("Date on the document, if it has one").fill(DOC_DATE);
    await dlg.getByLabel("Text of the document").fill(DOC);
    await dlg.getByRole("button", { name: "File document" }).click();
    await waitText(page.locator(".entry[aria-current=true]"), `Evidence filed: ${DOC_TITLE}`);
  });

  const run = page.locator("#propose");
  const live = await step("read the live control", async () => {
    await page.locator("#live-state").waitFor({ state: "visible", timeout: 20_000 });
    const sentence = one(await page.locator("#live-state").innerText()), enabled = (await run.getAttribute("aria-disabled")) !== "true";
    console.log(`  live control enabled: ${enabled ? "yes" : "no"}`);
    console.log(`  the page says: ${sentence}`);
    console.log(`  under the button: ${one(await page.locator("#propose-why").innerText())}`);
    await page.locator(".proposal").scrollIntoViewIfNeeded();
    await shot("02-before-live-step");
    return { enabled, sentence };
  });

  if (!go) {
    console.log("Stopped before the paid step (no --go). Nothing was sent for analysis.");
    await step("sign out", signOut);
    await browser.close();
    process.exit(0);
  }
  if (!live.enabled) { stepName = "run the live analysis (the one paid call)"; throw new Error("the live control is not enabled, so the paid step was not attempted and nothing was sent"); }

  const job = await step("run the live analysis (the one paid call)", async () => {
    // Exactly one click. The response to that click carries the job ID; it is then polled by absolute URL.
    const [res] = await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/systems\/[^/]+\/proposal$/.test(new URL(r.url()).pathname), { timeout: 30_000 }), run.click()]);
    if (!res.ok()) throw new Error(`the proposal request answered ${res.status()}: ${one(await res.text()).slice(0, 300)}`);
    const id = (await res.json()).job.id;
    const until = Date.now() + 120_000;
    for (;;) {
      const r = await context.request.get(`${base}/api/jobs/${id}`);
      if (!r.ok()) throw new Error(`job status answered ${r.status()}`);
      const j = (await r.json()).job;
      if (j.status !== "queued" && j.status !== "running") return j;
      if (Date.now() > until) throw new Error("the job did not finish within 120 seconds; it was not retried");
      await new Promise((ok) => setTimeout(ok, 2000));
    }
  });
  const result = job.result ? JSON.parse(job.result) : {};
  console.log(`  job status: ${job.status}   mode: ${job.mode}   model: ${result.model ?? "(none)"}   prompt version: ${result.prompt_version ?? "(none)"}${job.error ? `   error code: ${job.error}` : ""}`);
  if (job.status !== "reviewable") {
    await page.waitForTimeout(3000);
    await shot("03-live-step-failed");
    throw new Error(`the live analysis ended as "${job.status}" (${job.error ?? "no code"}); it was not retried`);
  }

  await step("read the result as the page shows it", async () => {
    const label = page.locator(".proposal .live-label, .proposal .rec-label").first();
    await label.waitFor({ state: "visible", timeout: 30_000 });
    console.log(`  label on the result: ${one(await label.innerText())}`);
    console.log(`  recorded-example label present: ${(await page.locator(".proposal .rec-label").count()) ? "YES (wrong for a live run)" : "no"}`);
    const silent = page.locator(".proposal .p-silent");
    if (await silent.count()) await silent.locator("summary").click();
    console.log(`  ${one(await page.locator(".proposal .p-meta").innerText())}`);
    console.log("  fields:");
    for (const row of await page.locator(".proposal dl.fields > div").all()) console.log(`    ${one(await row.innerText())}`);
    console.log("  clauses:");
    for (const row of await page.locator(".proposal .findings li").all()) console.log(`    ${one(await row.innerText())}`);
    for (const box of await page.locator(".proposal .p-box").all()) console.log(`  note: ${one(await box.innerText())}`);
    await page.locator(".proposal").scrollIntoViewIfNeeded();
    await shot("03-result-1440x900");
    await tallShot("03-result-1440-full", 1440);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".proposal").scrollIntoViewIfNeeded();
    await shot("03-result-390x844");
    await tallShot("03-result-390-full", 390);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await step("accept the proposal as the named owner", async () => {
    await page.getByRole("button", { name: "Accept the proposal into the record" }).click();
    await page.locator(".proposal .live-label").waitFor({ state: "detached", timeout: 30_000 });
    console.log(`  ${one(await page.locator(".record .status").innerText())}`);
    console.log(`  latest entry: ${one(await page.locator(".entry[aria-current=true]").innerText())}`);
    await tallShot("04-record-after-acceptance", 1440);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await step("export the redacted packet", async () => {
    await page.getByRole("button", { name: "Export a redacted packet as of this entry" }).click();
    const packet = page.locator(".packets li").first();
    await packet.waitFor({ state: "visible", timeout: 20_000 });
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), packet.getByRole("link", { name: "Download JSON" }).click()]);
    const file = join(dir, download.suggestedFilename());
    await download.saveAs(file);
    console.log(`  saved ${file}`);
    await packet.getByRole("link", { name: "Open printable packet" }).click();
    await page.locator(".pk-sheet h1").waitFor({ state: "visible", timeout: 20_000 });
    await shot("05-packet", true);
    writeFileSync(join(dir, "packet.pdf"), await page.pdf({ format: "A4", printBackground: false }));
    console.log(`  saved ${join(dir, "packet.pdf")} and 05-packet.png`);
  });

  await step("sign out and confirm the session is gone", async () => {
    await signOut();
    const r = await context.request.get(`${base}/api/session`);
    console.log(`  GET /api/session after sign out: ${r.status()}`);
    if (r.status() !== 401) throw new Error(`expected 401 after sign out, got ${r.status()}`);
  });
  await browser.close();
  console.log(`Done. Workspace ${created.ws} holds the record; screenshots and exports are in ${dir}.`);
} catch (e) {
  try { await browser?.close(); } catch { /* already closed */ }
  fail(e);
}
