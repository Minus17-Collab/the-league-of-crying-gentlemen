# M3 review (Claude subagent, read-only; replaces the paid Opus audit per owner 2026-12-11)

Verdict: FAIL as it stands; PASS WITH FIXES after F-01..F-05.

### F-01: typecheck fails: NAV_LINKS is undefined (blocker)
- Files: e2e/mobile.spec.ts:167
- Fix: change it back to NAV_LABELS (as on line 3 and the old desktop test).
- Depends on: none. Status: open

### F-02: the standings sticky column doesn't stick, and pins the wrong column (blocker)
- Files: src/components/SortableStandings.tsx:123 and :141-159, e2e/mobile.spec.ts test 2
- Behavior: the table's `overflow-hidden` makes the table the sticky cell's scroll container, so the cell never sticks (the e2e test measured cellLeft -352.5). Only the narrow Rank column was made sticky, but the owner's plan says to keep the team or manager name in view.
- Fix: change the table's `overflow-hidden` to `overflow-clip`. It clips the same way but creates no scroll container, so desktop stays the same. Remove sticky from Rank (header and body), and put `sticky left-0 z-10` plus the opaque row-matching background (medal, hover) on the Team cell instead (header and body). Test 2 must then measure the Team cell (`:nth-child(2)`). It must still fail on the old code.
- Depends on: none. Status: open

### F-03: the fade ends before the box's visible right edge on the bleed boxes (should-fix)
- Files: src/components/ScrollTable.tsx; callers SortableStandings, DraftBoardTabs
- Behavior: the `relative` wrapper doesn't get the `-mx-6`/`-mx-4` bleed, but the scroll box does. So the fade sits 24px (standings) or 16px (draft) inside the box's visible right edge.
- Fix: add a `wrapperClassName` prop. Callers pass `-mx-6` (or `-mx-4`) to the wrapper and `max-w-full px-6` (or `px-4`) to the box. The result is the same width at 1280.
- Depends on: none. Status: open

### F-04: the H2H fade paints over the rounded gold border (should-fix)
- Files: src/components/HeadToHeadMatrix.tsx:330, ScrollTable.tsx
- Fix: add a `fadeClassName` prop. H2H passes `inset-y-px right-px rounded-r-xl`. Give the fade `z-20` so the sticky `z-10` cells never paint over it.
- Depends on: F-03 (same ScrollTable fade markup). Status: open

### F-05: the draft sticky column pins the pick number, not the manager (should-fix, same intent as F-02)
- Files: src/components/DraftBoardTabs.tsx
- Fix: move the sticky + `bg-charcoal-700` from the Pick cell to the Manager cell (header and body), so the manager name stays in view.
- Depends on: none. Status: open

## Round 2 (Claude audit after the fix round, 2026-12-11)

F-01..F-05 verified fixed. Gate green; e2e 21/21 passed serially. 375 overflow is 0px everywhere except /history/2023 (out of scope, M5).

### F-06: desktop 1280 is not pixel-identical (should-fix)
- Files: src/components/SortableStandings.tsx, src/components/DraftBoardTabs.tsx
- Behavior: measured with before/after 1280 screenshots.
  - Draft: the opaque sticky Manager cell (z-10) paints over the 1px subpixel-antialiasing fringe at the left edge of the Player text. 131 pixels, max channel delta 147, at x=388 on every row.
  - History standings: the champion row's Rank and Team cells differ by up to 10 colour units (color-mix vs the translucent row background), and other rows by ≤3.
  - Hall of Fame and H2H diffs are photo noise on untouched pages.
- Fix: make the sticky behaviour mobile-only, so desktop renders exactly as before.
  - Every sticky cell (standings Team th/td, draft Manager th/td) gets `md:static` and loses its opaque/color-mix/hover background at md and up: `md:bg-transparent`, and `md:group-hover:bg-transparent` where hover was added.
  - The Rank `<th scope="row">` is no longer sticky, so it needs no background. Restore its className to exactly what main has: `px-4 py-3 text-left font-medium tabular-nums`. Remove the now-unused `cell` field from MEDAL.
  - Standings Team header th: `sticky left-0 z-10 bg-charcoal-600 md:static md:bg-transparent`. Team td: keep its classes, add `md:static md:bg-transparent md:group-hover:bg-transparent`.
  - Draft Manager th and td: add `md:static md:bg-transparent`.
  - Test 2 runs at 375, so it still applies.
- Depends on: F-02, F-05. Status: open

## Round 3 (after the blind subagent verification: all 6 checks pass, 1280 identical)

### F-07: scrolled content shows to the left of the pinned column at 375 (should-fix)
- Files: src/components/SortableStandings.tsx, src/components/DraftBoardTabs.tsx
- Behavior: sticky offsets are measured from inside the scroll box's padding. The standings box has `px-6` and the draft box `px-4`, so the pinned Team cell sticks at 24px and the Manager cell at 16px. Scrolled cells show through the strip to its left.
- Fix: replace `left-0` with `-left-6` on the standings Team th and td, and with `-left-4` on the draft Manager th and td. Keep `md:static` (no effect at md and up). Test 2's check (`cellLeft >= boxLeft - 1`) still holds.
- Depends on: F-02, F-05, F-06. Status: open

### Nits
- Test 4 (H2H select text) uses the selected option. Measuring the longest option is more robust.
- ResizeObserver only observes the children present at mount.
- The standings, draft and H2H boxes have no `label`, so they aren't focusable regions (same as before M3).

### Checked OK
- The heatmap losing `relative` has no effect (nothing inside it is absolutely positioned).
- The color-mix backgrounds match the old translucent rows to within rounding.
- No setState in an effect body, no hydration mismatch, no `!`/`any`/casts.
- There are no strict-mode locator conflicts.
