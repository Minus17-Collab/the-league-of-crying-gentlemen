---
plan: M2
audit: Mobile fix plan (Claude Doc https://claude.ai/artifact/Fqifyed5mESttCqM1ZukTg), 375px audit 2026-12-09
executor: Devin, model swe-2-high (free)
reviewer: Devin, Opus 5.5 (paid, owner-approved 2026-12-10, one read-only audit), then Claude
depends_on_plan: M1 (merged, main 28e40b6)
status: approved by owner 2026-12-11 ("finish all the steps")
---

# M2: Manager detail pages fit a 375px screen

## Shared rules (M2-M6)
- Display-only. Do NOT touch scripts/, supabase/, src/lib/records/, src/lib/data/, any data or scoring code, playwright.config.ts.
- No `!` non-null assertions, no `any`, no casts. Tailwind v4. Mobile styles at the default breakpoint; `sm:`/`md:` restore desktop. Interactive code must be "use client".
- Desktop must not change: before/after full-page screenshots at 1280px of /, /history/2025, /h2h, /draft, /hall-of-fame and one manager page must match (only the footer "Last updated" date may differ).
- Tests first: add tests to e2e/mobile.spec.ts that fail on the old code and pass after.
- Gate: pnpm typecheck && pnpm lint && pnpm exec vitest run --exclude ".agents/**" && pnpm build && pnpm test:e2e ; revert AGENTS.md if next dev appended to it.
- Coordination: claim files, stage by name, Devin never commits.
- STOP and ask if: desktop changes visibly, a file outside the list seems needed, a test can only pass by being weakened.

## Context
At 375px /managers/<id> overflows by 185px. Tables in src/app/managers/[franchiseId]/page.tsx at ~line 42 (draft picks: Player, Year, Pick, Season Points, VOE, Regrade, Draft Night Grade), ~189 (Top Scorers: Player, Position, Seasons, Total Points), ~256 (Rivalries: Opponent, Record, Points For, Points Against) are w-full tables with px-4 cells and no scroll wrapper. Owner decision: KEEP EVERY COLUMN (no hiding).

## Files
- Create: src/components/ScrollTable.tsx
- Edit: src/app/managers/[franchiseId]/page.tsx, e2e/mobile.spec.ts

## Tests
Remove test.fixme from the manager-page overflow case; add overflow checks for 3 more manager ids taken from /managers links. Must fail before, pass after.

## Steps
1. ScrollTable: `<div className="max-w-full overflow-x-auto rounded-lg">{children}</div>` with an optional `label` for an accessible region (role="region", aria-label, tabIndex=0 so keyboard users can scroll).
2. Wrap every table on the manager page in ScrollTable. Below 640px use px-2 py-2 cells (`px-2 py-2 sm:px-4 sm:py-3`) so less scrolling is needed. Keep all columns.
3. Any other element on the page wider than 375px (banner, stat cards, sparkline) must fit: fix with min-w-0 / flex-wrap only.

## Accept
0px page overflow on all 14 manager pages at 375px (document.documentElement.scrollWidth <= innerWidth); tables scroll inside their box; 1280px unchanged.
