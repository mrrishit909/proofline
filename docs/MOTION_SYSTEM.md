# Motion

Motion is used in three places, each to explain a change of state. Nothing moves on its own, loops for decoration or responds to scrolling.

| Where | What moves | What it explains | Duration | Reduced motion |
|---|---|---|---|---|
| Record sheet and walkthrough, on selecting an entry | Fields changed by that entry flash a violet wash that fades (`.chg`, `.wt-chg`, keyframes `flash`) | Which parts of the record that entry changed | 1.2 s ease-out, once | No animation. The text "Changed in this entry" under each changed field carries the same information |
| Policy index below 1024 px, on opening | The sheet rises 24 px and fades in (`rise`) | The index is a layer over the desk, not a new page | 180 ms ease-out | Appears at once |
| Loading states | Three dots appear in sequence after "Loading the review history" and similar (`dots`) | Work is in progress | 1.2 s steps, repeating until loaded | Static "..." |

`@media (prefers-reduced-motion: reduce)` removes every animation and transition and sets scroll behaviour to auto (`src/styles.css`, `src/walkthrough/walkthrough.css`). The whole journey works without motion; the browser tests run the axe scan and take screenshots with reduced motion on.

State changes that are not animated on purpose: selecting an entry redraws the record and index at once, role changes and dialogs appear without transition, and the phone's Record and Timeline switch cuts between panes while each keeps its scroll position. Every such change is announced through one polite live region.
