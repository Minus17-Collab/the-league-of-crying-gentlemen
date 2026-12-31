---
plan: M3
audit: Mobile fix plan (Claude Doc https://claude.ai/artifact/Fqifyed5mESttCqM1ZukTg), 375px audit 2026-12-09
executor: Devin, model swe-2-high (free)
reviewer: Devin, Opus 5.5 (paid, owner-approved, one read-only audit), then Claude
depends_on_plan: M2 (merged, main 06c35bd)
status: approved by owner 2026-12-11 ("finish all the steps")
---

# M3: Wide tables show that they scroll

## Shared rules (M2-M6)
- Display-only. Do NOT touch scripts/, supabase/, src/lib/records/, src/lib/data/, any data or scoring code, playwright.config.ts.
- No `!` non-null assertions, no `any`, no casts. Tailwind v4. Mobile styles at the default breakpoint; `sm:`/`md:` restore desktop. Interactive code must be "use client".
- Desktop must not change: before/after full-page screenshots at 1280px of /, /history/2025, /h2h, /draft, /hall-of-fame and one manager page must match (only the footer "Last updated" date may differ).
- Tests first: add tests to e2e/mobile.spec.ts that fail on the old code and pass after.
- Gate: pnpm typecheck && pnpm lint && pnpm exec vitest run --exclude ".agents/**" && pnpm build && pnpm test:e2e ; revert AGENTS.md if next dev appended to it.
- Coordination: claim files, stage by name, Devin never commits.
- STOP and ask if: desktop changes visibly, a file outside the list seems needed, a test can only pass by being weakened.

## Context (measured by Claude at 375px on main 06c35bd, static build)
- /history/2025: standings scroll inside `src/components/SortableStandings.tsx:106` `<div className="-mx-6 max-w-[calc(100%+3rem)] overflow-x-auto px-6">` (scrollWidth 752 vs 375). No hint that it scrolls; the Team/Manager column scrolls out of view.
- /draft: 17 boxes from `src/components/DraftBoardTabs.tsx:194` `<div className="-mx-4 max-w-[calc(100%+2rem)] overflow-x-auto px-4">` (608 vs 325). No hint.
- /h2h: heatmap box `src/components/HeadToHeadMatrix.tsx:329` (883 vs 325). Its row-header column is already sticky (about :334, :355). No hint. The two face-off `<select>`s (about :217 and :233) cut names ("Bryan Morg") at 375px.
- `src/components/ScrollTable.tsx` (from M2) is a Server Component: `max-w-full overflow-x-auto` + optional `label` (role=region, aria-label, tabIndex=0). It is used by the manager page; that page must keep working and stay pixel-identical at 1280.
- Out of scope (goes to M5): /history/2023 overflows 210px because of its own table in `src/app/history/2023/page.tsx:40`. Do not edit that file.

## Files
- Edit: src/components/ScrollTable.tsx, src/components/SortableStandings.tsx, src/components/DraftBoardTabs.tsx, src/components/HeadToHeadMatrix.tsx, e2e/mobile.spec.ts
- Do NOT touch anything else (including src/app/managers/**, which uses ScrollTable without new props).

## Acceptance tests (write first, in e2e/mobile.spec.ts, inside the 375px describe)
1. /history/2025: the standings scroll box contains an element `[data-testid="scroll-fade-right"]` that is visible when `scrollLeft = 0`; after setting the box's `scrollLeft` to its maximum (and dispatching/awaiting the scroll), the fade is hidden.
2. /history/2025: after scrolling the standings box fully right, the first cell of the first body row has `getBoundingClientRect().left >= box.getBoundingClientRect().left - 1` (sticky first column).
3. /draft: the first visible draft table box shows the fade at scrollLeft 0 (same check as 1, first part).
4. /h2h: for each face-off `<select>`, the selected option's text fits: measure the text width with a canvas `measureText` using the select's computed font, and assert `textWidth + 32 <= select.clientWidth` (32px = arrow + padding).
5. Desktop (1280 describe): on /history/2025 the fade element is hidden (the table fits, so no hint).
Locate the boxes robustly (for example `data-testid="scroll-table"` on the ScrollTable root), not by Tailwind class strings. Expected on the old code: 1-4 fail (no fade element, first column not sticky, names cut). 5 passes on both (guard). Do not weaken.

## Steps
1. ScrollTable becomes a `"use client"` component. New optional props, all off by default so the manager page is unchanged:
   - `fade?: boolean` — renders an absolutely positioned right-edge gradient `<div data-testid="scroll-fade-right" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-<bg> to-transparent">`, shown only while `scrollLeft + clientWidth < scrollWidth - 1`; recompute on scroll (passive listener) and on resize (ResizeObserver). Hidden by default (render hidden until measured) so nothing flashes at 1280. The gradient colour must match what is behind the table's right edge; take a `fadeFromClassName?: string` prop (for example "from-charcoal-700") so each caller sets it.
   - `className?: string` — extra classes for the scroll container, so callers can keep their existing bleed classes (`-mx-6 max-w-[calc(100%+3rem)] px-6` etc.) and the desktop layout stays identical.
   - The fade needs a positioned parent that does not scroll: wrap the scroll container in `<div className="relative">` only when `fade` is on (the manager page DOM must stay the same).
   - Add `data-testid="scroll-table"` on the scroll container.
   - Never call setState synchronously in an effect body (react-hooks/set-state-in-effect is an error): set state only inside the scroll / ResizeObserver callbacks.
2. SortableStandings: replace the div at :106 with `<ScrollTable fade fadeFromClassName=... className="-mx-6 max-w-[calc(100%+3rem)] px-6">`, and make the first column sticky: `sticky left-0 z-10` plus a solid background equal to its row's background on the first `th`/`td` of every row (header and body), including any hover/highlight row states. No visual change at 1280 (the table fits, so sticky never engages and the background equals what was there).
3. DraftBoardTabs: same for the wrapper at :194 (`className="-mx-4 max-w-[calc(100%+2rem)] px-4"`), sticky first column the same way.
4. HeadToHeadMatrix: wrap the heatmap scroll box at :329 in ScrollTable with fade (keep its existing classes via className; its sticky column already exists, leave it).
5. HeadToHeadMatrix selects: below 640px stack the two face-off selects full width (`flex-col`, `w-full`) with "vs" between them; `sm:` restores the current row layout exactly.

## Accept
Tests 1-5 pass; the M1/M2 tests still pass; 0px page overflow everywhere it was 0 before; 1280px screenshots unchanged (no fade visible, nothing moves).
