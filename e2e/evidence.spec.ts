// Writes real screenshots of the built app into evidence/. Chromium only.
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
    if (w < 1024) { await page.getByRole("button", { name: /^Index/ }).click(); await expect(page.getByRole("dialog", { name: "Policy index" })).toBeVisible(); await shot("workspace-index"); await page.getByRole("button", { name: "Close" }).click(); }

    // The Claude step: register the sample meeting assistant as its owner and stop at the proposal.
    await page.getByRole("button", { name: "Owner", exact: true }).click();
    await expect(page.getByRole("button", { name: "Owner", exact: true })).toHaveAttribute("aria-pressed", "true");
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
      await expect(page.locator(".findings")).toContainText("RET-02");
      await page.getByRole("button", { name: /Export a redacted packet/ }).click();
      await page.getByRole("link", { name: "Open printable packet" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Minutely");
      await shot("packet", true);
      await page.goto("/no-such-page");
      await shot("404");
    }
  });
}
