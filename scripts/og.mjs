// Renders public/og.svg to public/og.png (1200x630) with the Chromium that Playwright installed. Run: node scripts/og.mjs
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const svg = readFileSync(new URL("../public/og.svg", import.meta.url), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<body style="margin:0">${svg.replace("<svg ", '<svg width="1200" height="630" ')}</body>`);
await page.screenshot({ path: new URL("../public/og.png", import.meta.url).pathname });
await browser.close();
console.log("public/og.png written");
