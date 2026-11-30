# Visual design

Direction: a quiet records office. The record is the image; there are no photographs, icons from a library or cards. Source of truth for tokens: the top of `src/styles.css`. Approved brief: `design/proofline/brief.md` in the coordinating repository.

## Type

| Role | Face | Use |
|---|---|---|
| Text and headings | Atkinson Hyperlegible Next, 300, 400, 600, 700 | 300 for the landing date and record titles, 400 body, 600 labels and entry titles, 700 wordmark |
| Identifiers | Atkinson Hyperlegible Mono, 400, 600 | Clause IDs, record numbers, entry numbers, version numbers, counts |

Scale (px size over line height): 13/16 uppercase label with 0.06em tracking, 15/22 secondary, 17/24 body (16/24 on phones), 21/28, 28/36, 44/48 record title, 88/88 landing date (64 below 1280, 44 on phones). Rhythm: 8 px unit, 24 px body line, 40 px between sections. Reading widths: record sheet 680 px, landing prose 62ch, explanations 52ch.

## Colour

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--plum` | #2E1437 | Policy index, landing trail, phone switch bar | |
| `--paper` | #F4F0FA | Record and history ground | |
| `--ink` | #23122B | Text on paper | 15.7:1 |
| `--margin` | #5E4A69 | Secondary text | 7.0:1 on paper |
| `--seal` | #6B2FA0 | Links, buttons, selected entry, human mark, decision rule | 7.4:1 on paper; white on seal 8.3:1 |
| `--unknown` | #8A4B00 | Unknown values, re-evaluation, overdue, policy-rule mark | 6.1:1 on paper |
| `--unknown-on-plum` | #F2C078 | The same meanings on plum | 9.9:1 |
| `--on-plum`, `--on-plum-dim` | #EDE6F7, #CDBEDD | Text on plum | 13.6:1, 9.4:1 |
| `--rule`, `--wash` | #D6CBE6, #E7DDF4 | Hairlines; selected row ground | non-text |

Contrast figures are from the design brief; the automated axe scan in `e2e/journey.spec.ts` checks AA on every screen. Amber always comes with words ("unknown", "Overdue by 77 days"), never colour alone.

## Marks

CSS shapes, each with its label: filled circle "Human", open diamond "AI-suggested, accepted by <name>", open square "Policy rule".

## Layout

- Desk at 1440: history 400, record fluid (sheet 680), index 420. 1024 to 1279: 288, fluid, 288. Below 1024 the index is a full-screen sheet. Below 768 one pane at a time with a Record and Timeline switch at the bottom edge.
- Below 1280 the bar is one line: the acting member's name and role, and a "Sample" menu holding the role switch, the policy index and navigation.
- Landing: fluid paper beside a 440 px plum column; stacked below 1024.
- Inbox, Clients, Settings, Pricing: one ruled column, tables that become labelled stacks below 1024.

## Controls

Buttons are 44 px tall or more (48 on the phone switch). Focus is a 3 px seal outline with 2 px offset, amber on plum. An action that is not allowed stays focusable (`aria-disabled`) with the reason printed beneath it, the same sentence the server returns. Dialogs are native `<dialog>`; focus returns to the opening control.
