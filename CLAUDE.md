# Notes for agents and contributors

## README: keep "What it adds to standard DSpace" current

A user-visible feature, a new setting that upstream lacks, or a change to what
the stack patches belongs in README.md, in the section "What it adds to standard
DSpace". User-interface features go first. When a branch with an "In
development" entry is merged, move that entry into the main list. Keep the
compatibility claims true: if a change alters the database schema, the REST API
or upstream behaviour visible to harvesters, say so there.

## Appearance: colours must pass the contrast checks

Any new or changed palette, preset, layout scheme or CSS that affects colours
(`images/frontend/overlay/src/app/appearance/engine/`) must pass the contrast
checks in **both light and dark mode** before it is committed:

1. `cd images/frontend/appearance && npm ci && npm test` — the engine tests
   check every text/background pair the CSS paints (`contrastPairs()` in
   `render.ts`) for every preset, palette and layout × palette combination:
   WCAG AA (4.5:1 text, 3:1 icons/UI parts), AAA for the high-contrast palette.
   A new colour rule that puts text on a background belongs in
   `contrastPairs()` too.
2. On a running site with the theme published:
   `python3 scripts/appearance-contrast.py http://localhost:8088` (Playwright;
   checks home, `/statistics` and an item's statistics in both modes; add
   `/search` and an item page when you touched those). Look at the statistics
   page and its tables yourself as well: they are where palette leaks show
   first (light text on white rows).

Never ship a palette, preset or default with a contrast warning; fix the
colours instead of lowering a threshold.
