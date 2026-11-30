# Lighthouse, landing page

**Lab, emulated.** Not field data and not a real phone.

- Date: 2026-11-29
- Target: `http://localhost:8790/` served by `npm run preview` (production build, local Worker and D1)
- Tool: Lighthouse 13.6.0, default mobile preset (emulated mid-range phone, simulated slow 4G), headless Chromium installed by Playwright
- Command:

```
CHROME_PATH="<Playwright Chromium>/Google Chrome for Testing" \
npx lighthouse http://localhost:8790/ --only-categories=performance,accessibility \
  --chrome-flags="--headless=new" --output=json --output-path=lh.json --quiet
```

| Metric | Result | Target |
|---|---:|---:|
| Performance | 100 | 90 or more |
| Accessibility | 100 | 95 or more |
| Largest Contentful Paint | 0.8 s | 2.5 s or less |
| Cumulative Layout Shift | 0 | 0.1 or less |
| First Contentful Paint | 0.8 s | |
| Total Blocking Time | 10 ms | |

One run. Every target was met on the first measurement, so nothing was changed and there is no "after". A local server has no network distance; a deployed measurement will be slower and is pending deploy.

## Zoom and reflow

Checked with Playwright in `e2e/evidence.spec.ts` and `e2e/journey.spec.ts`:

- 320 CSS px wide (WCAG 1.4.10): no horizontal scrolling on any route; screenshots `landing-reflow-320.png`, `workspace-reflow-320.png`.
- 200% zoom, emulated as a 1440x900 window with 720x450 CSS px at device scale 2 (WCAG 1.4.4): no horizontal scrolling, the decision is on screen; screenshots `landing-zoom-200.png`, `workspace-zoom-200.png`.

This is emulation. Browser text-only zoom and a real device were not checked.
