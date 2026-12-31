Shared rules for M2-M6 (repeat of M1 invariants)
- Executor: Devin swe-2-high (free). Reviewer: Devin Opus 5.5 (paid, owner-approved, ONE read-only audit per plan), then Claude.
- Display-only. Do NOT touch scripts/, supabase/, src/lib/records/, src/lib/data/, any data or scoring code, playwright.config.ts.
- No `!` non-null assertions, no `any`. Tailwind v4. Mobile styles at the default breakpoint; `sm:`/`md:` restore desktop. Interactive code must be "use client".
- Desktop must not change: before/after full-page screenshots at 1280px of /, /history/2025, /h2h, /draft, /hall-of-fame and one manager page must match (only the footer "Last updated" date may differ).
- Tests first: each plan adds tests to e2e/mobile.spec.ts that fail on the old code and pass after.
- Gate: pnpm typecheck && pnpm lint && pnpm exec vitest run --exclude ".agents/**" && pnpm build && pnpm test:e2e ; revert AGENTS.md if next dev appended to it.
- Coordination: claim files, stage by name, Devin never commits.
- STOP and ask if: desktop changes visibly, a file outside the list seems needed, a test can only pass by being weakened.

# M2: Manager detail pages fit a 375px screen
Context: at 375px /managers/<id> overflows by 185px. Tables in src/app/managers/[franchiseId]/page.tsx at ~line 42 (draft picks: Player, Year, Pick, Season Points, VOE, Regrade, Draft Night Grade), ~189 (Top Scorers: Player, Position, Seasons, Total Points), ~256 (Rivalries: Opponent, Record, Points For, Points Against) are w-full tables with px-4 cells and no scroll wrapper. Owner decision: KEEP EVERY COLUMN (no hiding).
Files: create src/components/ScrollTable.tsx; edit src/app/managers/[franchiseId]/page.tsx; edit e2e/mobile.spec.ts.
Tests: remove test.fixme from the manager-page overflow case; add overflow checks for 3 more manager ids taken from /managers links. Must fail before, pass after.
Steps:
1. ScrollTable: `<div className="max-w-full overflow-x-auto rounded-lg">{children}</div>` with an optional `label` for an accessible region (role="region", aria-label, tabIndex=0 so keyboard users can scroll).
2. Wrap every table on the manager page in ScrollTable. Below 640px use px-2 py-2 cells (`px-2 py-2 sm:px-4 sm:py-3`) so less scrolling is needed. Keep all columns.
3. Any other element on the page wider than 375px (banner, stat cards, sparkline) must fit: fix with min-w-0 / flex-wrap only.
Accept: 0px page overflow on all 14 manager pages at 375px (script: document.documentElement.scrollWidth <= innerWidth); tables scroll inside their box; 1280px unchanged.

# M3: Wide tables show that they scroll
Context: History season standings (src/components/SortableStandings.tsx ~line 106, table min-w-[44rem]), Draft tables (src/components/DraftBoardTabs.tsx ~line 194, min-w-[36rem]) and the H2H heatmap (src/components/HeadToHeadMatrix.tsx ~line 329) scroll sideways with no visual hint; Team/Manager columns scroll out of view. H2H face-off selects (~lines 217 and 233) cut names ("Bryan Morg") at 375px.
Files: edit src/components/ScrollTable.tsx (from M2), SortableStandings.tsx, DraftBoardTabs.tsx, HeadToHeadMatrix.tsx, e2e/mobile.spec.ts.
Tests: at 375px on /history/2025: a fade element (data-testid="scroll-fade-right") is visible when scrollLeft=0 and hidden after scrolling the box fully right; the first column cell stays within the box's left edge after scrolling (sticky). On /h2h: each face-off <select> has scrollWidth <= clientWidth (text not cut).
Steps:
1. ScrollTable gets a client-side right-edge gradient fade (absolute, pointer-events-none, w-8, from-transparent to the card colour) shown while scrollLeft + clientWidth < scrollWidth - 1, updated on scroll and resize; and an option `stickyFirstColumn` that applies `sticky left-0 z-10` with the row background to the first cell of each row.
2. Use ScrollTable (with stickyFirstColumn) for standings, draft tables and the heatmap (heatmap row-header column sticky). Remove the old ad-hoc -mx/overflow wrappers they replace.
3. H2H selects: below 640px stack the two selects full width (flex-col, w-full), "vs" between them.
Accept: tests pass; at 1280px, where tables fit, no fade shows and nothing moves.

# M4: Tap targets at least 40px tall on phones
Context: at 375px many standalone links/buttons are under 32px tall (Hall of Fame 111, Draft 133, History 2025 37). E.g. "See top 5" toggle in src/components/RecordCard.tsx is ~16px.
Files: RecordCard.tsx, src/app/hall-of-fame/page.tsx (jump pills, season record buttons), DraftBoardTabs.tsx (year/view tabs), History season page section pills and breadcrumb/prev-next links (src/app/history/[year]/page.tsx), footer links in src/app/layout.tsx, e2e/mobile.spec.ts.
Tests: at 375px on /, /history/2025, /draft, /hall-of-fame, /h2h: every visible a/button/select that is NOT inside a <p> or table cell text has getBoundingClientRect().height >= 40.
Steps: add `min-h-10` (or py padding) with `inline-flex items-center` below md, keep `md:` values so desktop is identical. Do not change font sizes.
Accept: test passes; 1280px screenshots unchanged.

# M5: Final mobile pass
1. Run the overflow + small-target audit on every page type at 375px and 768px (/, /history, /history/2023..2026, /h2h, /managers, all manager pages, /draft, /hall-of-fame, /records/2024, /records/2025, a recap page, 404). Fix anything left that is under ~20 lines of display-only change; list the rest.
2. Grep AGENTS.md, ROADMAP.md, RUNBOOK.md, .devin/rules for statements that mobile is unsupported/deferred and update them.
3. Full gate + e2e; 375 and 1280 screenshot set.

# M6: Header order (owner request, after mobile)
Change NAV_LINKS in src/app/layout.tsx (~line 74) to: History, H2H, Managers, Hall of Fame, Draft. This also reorders the phone menu and footer (same list). Update NAV_LABELS order in e2e/mobile.spec.ts only if a test checks order. Gate + e2e. No Opus audit needed for this one-line change.
