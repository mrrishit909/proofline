// Writes real screenshots of the built app into evidence/. Chromium only.
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test.skip(({ browserName }) => browserName !== "chromium", "screenshots are taken once");

for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]] as const) {
  test(`screenshots at ${w}x${h}`, async ({ page }) => {
    const shot = (name: string, fullPage = false) => page.screenshot({ path: `evidence/${name}-${w}x${h}.png`, fullPage });
    await page.setViewportSize({ width: w, height: h });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await shot("landing");
    if (w === 1440 || w === 390) await shot("landing-full", true);
    await page.getByRole("button", { name: "See this record as it stood on any date" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Meeting assistant (Notewell Scribe)" })).toBeVisible();
    await shot("workspace");
    if (w < 768) { await page.getByRole("button", { name: "Timeline" }).click(); await shot("workspace-timeline"); await page.getByRole("button", { name: "Record", exact: true }).click(); }
    const menu = page.locator("details.menu > summary");
    if (w < 1280) { await menu.click(); await shot("workspace-menu"); await page.keyboard.press("Escape"); }
    if (w < 1024) { await menu.click(); await page.getByRole("button", { name: /^Policy index/ }).click(); await expect(page.getByRole("dialog", { name: "Policy index" })).toBeVisible(); await shot("workspace-index"); await page.getByRole("button", { name: "Close" }).click(); }

    // The partner's screens, as the reviewer.
    for (const to of ["inbox", "clients", "pricing", "settings", "walkthrough"]) { await page.goto(`/${to}`); await expect(page.getByRole("heading", { level: 1 })).toBeVisible(); await shot(to); }
    await page.goto("/workspace?entry=25");
    await expect(page.getByRole("heading", { level: 1, name: "Meeting assistant (Notewell Scribe)" })).toBeVisible();

    // The Claude step: register the sample meeting assistant as its owner and stop at the proposal.
    if (w < 1280) await menu.click();
    await page.getByRole("button", { name: "Owner", exact: true }).click();
    await expect(page.getByRole("button", { name: "Owner", exact: true })).toHaveAttribute("aria-pressed", "true");
    if (w < 1280) await page.keyboard.press("Escape");
    if (w < 768) await page.getByRole("button", { name: "Timeline" }).click();
    await page.getByRole("button", { name: "Register a system" }).click();
    await expect(page.getByRole("dialog", { name: /Register a system/ })).toBeVisible();
    await shot("register-dialog");
    await page.getByRole("button", { name: "Register and read the note" }).click();
    await expect(page.getByText("Recorded example, not a live analysis", { exact: true })).toBeVisible();
    await page.locator(".proposal").scrollIntoViewIfNeeded();
    await shot("proposal");
    if (w === 1440 || w === 390) {
      await page.getByRole("button", { name: "Accept the proposal into the record" }).click();
      await expect(page.locator(".record .status")).toContainText("Finding open");
      await page.getByRole("button", { name: /Export a redacted packet/ }).click();
      await page.getByRole("link", { name: "Open printable packet" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Minutely");
      await shot("packet", true);
      await page.goto("/no-such-page");
      await shot("404");
    }
  });
}

// Operational states, each reached through the real code path with the network held, cut or filtered.
test("screenshots of a loading state, an error with retry and an empty state", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/workspace");
  await page.getByRole("button", { name: "Start the sample" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meeting assistant (Notewell Scribe)" })).toBeVisible();

  let release = () => {};
  await page.route("**/api/workspace", async (r) => { await new Promise<void>((ok) => { release = ok; }); await r.continue(); });
  await page.goto("/workspace");
  await expect(page.getByText("Loading the review history")).toBeVisible();
  await page.screenshot({ path: "evidence/state-loading-1440x900.png" });
  release();
  await expect(page.locator(".hlist .entry").first()).toBeVisible();
  await page.unroute("**/api/workspace");

  await page.route("**/api/workspace", (r) => r.abort());
  await page.goto("/inbox");
  await expect(page.getByRole("alert")).toContainText("This did not load");
  await expect(page.getByRole("alert")).toContainText("The server could not be reached");
  await page.screenshot({ path: "evidence/state-error-retry-1440x900.png" });
  await page.unroute("**/api/workspace");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("ol.inbox > li").first()).toBeVisible();

  await page.getByLabel("Kind").selectOption({ label: "Incident follow-ups" });
  await expect(page.locator(".empty")).toContainText("Nothing is due here.");
  await page.screenshot({ path: "evidence/state-empty-1440x900.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "evidence/state-empty-390x844.png" });
});

// WCAG 1.4.10 reflow (320 CSS px wide) and 1.4.4 resize (200%: a 1440x900 window zoomed to 200% has 720x450 CSS px).
test("screenshots at 320 px and at 200% zoom for the two main screens", async ({ browser }) => {
  for (const [name, viewport, deviceScaleFactor] of [["reflow-320", { width: 320, height: 640 }, 1], ["zoom-200", { width: 720, height: 450 }, 2]] as const) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor, reducedMotion: "reduce", baseURL: "http://localhost:8790" });
    const page = await ctx.newPage();
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await page.screenshot({ path: `evidence/landing-${name}.png` });
    await page.getByRole("button", { name: "See this record as it stood on any date" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Meeting assistant (Notewell Scribe)" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await expect(page.locator(".record .decision").first()).toBeVisible();
    await page.screenshot({ path: `evidence/workspace-${name}.png` });
    await ctx.close();
  }
});

// The pilot path: sign-in, the policy editor, and a pilot record with the live control stating why it is off (no key is bound locally).
test("screenshots of the pilot path", async ({ page }) => {
  test.skip(!!process.env.E2E_BASE_URL, "creates a pilot workspace in the local database");
  const out = execFileSync("node", ["scripts/create-pilot.mjs", "Ashgrove pilot (screenshots)", "Ashgrove Solicitors", "Rosalind Achterberg"], { encoding: "utf8" });
  const ws = out.match(/Workspace ID: (pilot_[0-9a-f]+)/)![1]!, code = out.match(/Invite code:\s+(\S+)/)![1]!;
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    const shot = (name: string) => page.screenshot({ path: `evidence/pilot-${name}-${w}x${h}.png` });
    await page.setViewportSize({ width: w, height: h });
    await page.context().clearCookies();
    await page.goto("/login");
    await page.evaluate(() => document.fonts.ready);
    await shot("login");
    await page.getByLabel("Workspace ID").fill(ws);
    await page.getByLabel("Invite code").fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    if (w === 1440) {
      await shot("empty");
      await page.goto("/policy");
      await page.locator(".paste summary").click();
      await page.getByLabel("One clause per line, as: ID | Title | Text").fill("S-1 | Supplier is named | The record names the company that supplies the tool.\nK-4 | Keeping period | A dated statement says how long the tool keeps what it is given.");
      await page.getByRole("button", { name: "Replace the clauses below with these" }).click();
      await page.getByRole("group", { name: "Clause 2" }).getByLabel("Answered by the inventory field").selectOption("retention");
      await page.getByRole("button", { name: "Save as draft" }).click();
      await expect(page.getByRole("button", { name: "Put v1 into effect" })).toBeVisible();
      await shot("policy");
      await page.getByRole("button", { name: "Put v1 into effect" }).click();
      await expect(page.locator(".lede")).toContainText("Policy v1 is in effect");
      await page.goto("/workspace");
      await page.getByRole("button", { name: "Register a system" }).click();
      await page.getByLabel("System name").fill("Contract review (Lexmere)");
      await page.getByLabel("Tool description or vendor note").fill("Lexmere Review is supplied by Lexmere Ltd, Bristol.\nUploaded contracts are erased 30 days after the engagement ends.");
      await page.getByRole("button", { name: "Register and read the note" }).click();
      await expect(page.locator("#live-state")).toBeVisible();
    } else { await page.goto("/policy"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("Policy"); await shot("policy"); await page.goto("/workspace"); await expect(page.locator("#live-state")).toBeVisible(); }
    await shot("desk");
  }
});
