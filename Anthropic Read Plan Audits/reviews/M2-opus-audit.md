# M2 audit: manager detail pages fit a 375px screen (Opus 5.5, read-only)

- Plan: `Anthropic Read Plan Audits/plans/M2-manager-pages-fit.md`
- Change audited: worktree `.worktrees/mobile-m2`, branch `mobile-m2`, base `origin/main` 28e40b6
- Inputs read: `.agents/m2-diff.txt`, `src/app/managers/[franchiseId]/page.tsx` (new; old version reconstructed from the diff), `src/components/ScrollTable.tsx` (new, untracked), `e2e/mobile.spec.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/components/SeasonTrendSparkline.tsx`, `src/components/ManagerPhoto.tsx`, `playwright.config.ts` (grep only), the other `overflow-x-auto` wrappers in `src/` (`HeadToHeadMatrix.tsx:329`, `SortableStandings.tsx:106`, `DraftBoardTabs.tsx:194`), `AGENTS.md`, and the M1 Opus audit (for format).
- Method: I only read files. I ran no commands, tests, builds or screenshots. Every measured number below is Claude's evidence (gate green: typecheck, lint, vitest 274/274, build, e2e 16 passed; static build at 375px: 14/14 manager pages overflow 0px after, 0–212px before; new spec on the OLD code run serially: 4/4 manager overflow tests fail with scrollWidth 560/570/587/381; run in parallel on the old code, 2 of them passed because the dev server threw "SyntaxError: Unexpected end of JSON input" while compiling; 1280px diffs: manager page differs in 147 px, all at x=80–100 and x=1180–1200, rows 1100–2085). A statement marked **(not run)** is my inference from the source, and Claude needs to confirm it.

## Summary

| # | Title | Severity |
|---|-------|----------|
| F-01 | The wrapper's `rounded-lg` clips the table's square corners, so the 1280px page is not pixel-identical (147 px) | should-fix |
| F-02 | The overflow tests never check that the page rendered, so a compile error or a 404 passes as "no overflow" | should-fix |
| F-03 | At 375px the `w-full` tables shrink to min-content before they scroll, so "Rd 1 (#3)" breaks over up to 3 lines | should-fix |
| F-04 | `tabIndex=0` makes every labelled table a tab stop, including on desktop where nothing scrolls | nit |
| F-05 | The region's `aria-label` repeats the table caption, so screen readers announce the name twice | nit |
| F-06 | `min-w-0` on `StatCard` does nothing, and on the `h1` it doesn't stop a long unbreakable word from overflowing | nit |
| F-07 | Nothing on screen shows that a table scrolls sideways at 375px | nit |

Counts: 0 blockers, 3 should-fix, 4 nits.

## Requirement-by-requirement check

| Plan requirement | Met? | Evidence |
|---|---|---|
| Create `src/components/ScrollTable.tsx` with `max-w-full overflow-x-auto rounded-lg` | Yes (adds focus classes) | `ScrollTable.tsx:20`. The `rounded-lg` the plan asked for causes F-01. |
| Optional `label` gives `role="region"`, `aria-label`, `tabIndex=0` | Yes | `ScrollTable.tsx:17-19`. All three attributes depend on `label`, so without a label the div is a plain div. |
| Wrap every table on the manager page | Yes | Draft-pick table (used twice, best and worst) `page.tsx:43,73` (call sites `:234`, `:244`); Top Scorers `:192,214`; Rivalries `:261,293`. The only other table on the page is the `sr-only` data table inside `SeasonTrendSparkline.tsx:86`. It's 1px and clipped, so it correctly isn't wrapped. |
| Cells `px-2 py-2 sm:px-4 sm:py-3` | Yes, every `th`/`td` | Draft `page.tsx:48-54` (7 `th`), `:60-68` (1 `th` + 6 `td`); Top Scorers `:197-200`, `:206-209`; Rivalries `:266-269`, `:275`, `:283`, `:287-288`. A grep for bare `px-4 py-3` in the file finds only the `sm:` forms. |
| Keep every column | Yes | Draft 7/7 (Player, Year, Pick, Season Points, VOE, Regrade, Draft Night Grade); Top Scorers 4/4; Rivalries 4/4. Diff lines 83-89, 157-160, 217-220 match the removed lines 57-63, 139-142, 189-192 one for one. |
| Other wide elements fixed with `min-w-0`/`flex-wrap` only | Yes | Banner row `flex-wrap` at `page.tsx:108`; `h1` `min-w-0` at `:114`; `StatCard` `min-w-0` at `:302`. No other class changed. See F-06 on whether the `min-w-0`s do anything. |
| Tests: remove `test.fixme`, add 3 more manager ids | Yes | fixme removed (diff line 33); ids at `e2e/mobile.spec.ts:6-8`, used in `ROUTES` at `:16-18`. |
| Tests fail before, pass after | Yes, when run serially | Claude: 4/4 fail on the old code (overflow 185/195/212/6 px), and pass on the new code. Robustness gap: F-02. |
| Accept: 0px overflow on all 14 manager pages at 375px | Yes | Claude's static-build measurement, 14/14 at 0px. |
| Accept: tables scroll inside their box | Yes, by construction **(not run)** | Each wrapper is a scroll container that stretches to the column width (`flex-col` cross axis), and scroll containers have `min-width: 0`. |
| Accept: 1280px unchanged | Not quite | 147 px differ, all at table corners (F-01). |
| Display-only; no `scripts/`, `supabase/`, `src/lib/**`, `playwright.config.ts` | Yes | See check (5). |

## Cross-cutting checks

**(2) Tests.**
- Fail before, pass after: yes. Claude's serial run on the old code gave scrollWidth 560/570/587/381 against innerWidth 375, so all four manager tests fail. The fourth manager (`9f44fd43…`) fails by only 6px, which is probably the banner rather than a table. It still catches a regression.
- Not weakened: the only removal is the `test.fixme` the plan told the executor to remove. The assertion (`scrollWidth <= innerWidth`, `:33`) is unchanged and strict. There's no tolerance and no retry.
- The test data is fine. The three new ids must be real manager pages, because a 404 page is narrow and wouldn't have overflowed on the old code.
- Robustness: weak. See F-02. Claude's parallel run already showed a false pass.

**(3) Desktop unchanged.**
- Cells: at >= 640px, `sm:px-4 sm:py-3` gives the same computed padding as the old `px-4 py-3`. Tailwind v4 emits the `sm:` variants after the base utilities.
- Banner: `flex-wrap` changes nothing while the row fits on one line, and at 1280 it fits easily (112px photo, name, badge, inside about 1100px).
- `min-w-0`: it does nothing at 1280 (F-06).
- The 147 px: see F-01. The fix is to drop `rounded-lg` from the wrapper. Giving the wrapper the same radius or overflow as the card can't help, because both already use `rounded-lg` (0.5rem). The difference is that the table's own radius isn't drawn, and the wrapper's clip is.
- /h2h: the differences around the avatars aren't from M2. Nothing on that route imports a changed file (`ScrollTable` is used only on the manager page, and `page.tsx` is a route file). That fits Next `<Image>` decode or resampling noise. Re-run that pair once to confirm.

**(4) Type safety.** The diff and `ScrollTable.tsx` contain no `!` non-null assertions, no `any`, no `as` casts and no `@ts-` comments. `p.voe != null` (`page.tsx:66`) is a comparison, not an assertion. `React.ReactNode` without an import matches the existing convention (`NavLink.tsx:6`, `Disclosure.tsx:12`). `ScrollTable` has no `"use client"`, which is correct: it's a Server Component with no hooks or handlers.

**(5) Scope.** The tracked diff touches only `e2e/mobile.spec.ts` and `src/app/managers/[franchiseId]/page.tsx`. The new file is `src/components/ScrollTable.tsx`. That matches the plan's file list exactly. The worktree's `AGENTS.md` has no `nextjs-agent-rules` block, so `next dev` didn't append to it. Limitation: I couldn't run `git status`, so this rests on `.agents/m2-diff.txt` and the stated untracked file. Claude should check `git status --porcelain` once before staging. R-04 docs grep (`fixme`, `fixed in M2`, `overflows by`, `185px`, `ScrollTable` in AGENTS.md, ROADMAP.md, RUNBOOK.md, `.devin/rules`, `e2e/`, `docs/`): no hits, so no doc is left saying something false.

**(6) ScrollTable accessibility.**
- `role="region"` only with a label: yes (`:17`). A region without a name isn't a landmark, and the code avoids rendering one.
- Focusable scroll region: `tabIndex={0}` when labelled (`:19`). That meets axe `scrollable-region-focusable` and WCAG 2.1.1. Arrow keys scroll a focused overflow container in Chromium, Firefox and WebKit.
- Focus ring: visible. The base rule `:focus-visible { outline: 2px solid amber; outline-offset: 2px }` (`globals.css:120-123`) applies, and the utilities `focus-visible:outline-2 focus-visible:outline-amber` (`:20`) only restate width and colour, so they're redundant but harmless. An element's outline isn't clipped by its own `overflow`, and no ancestor (`section`, `main`) clips, so the 2px offset ring shows in full **(not run)**. It follows the `rounded-lg` radius. After F-01 it would be square.
- Smaller issues: F-04 (a tab stop even when nothing scrolls) and F-05 (the name is announced twice).

**(7) Cell padding.** It's correct on all 30 cells (see the table above). All 15 columns are kept.

**(8) Other risks.**
- Sticky/stacking: `overflow-x: auto` doesn't create a stacking context or a containing block for positioned children. The tables have no sticky cells, so the sticky header (`layout.tsx:99`, `z-40`) is unaffected. The `sr-only` caption is `position: absolute`. Its containing block lies outside the wrapper, so it isn't clipped by the wrapper and doesn't add to its scroll width. It's 1px and clipped anyway.
- Vertical scrollbar: `overflow-x: auto` turns `overflow-y` to `auto`. A collapsed outer border spilling half a pixel past the table box would make the wrapper scroll vertically, or would clip the full edges. Claude's diff shows changes only in the corner pixels, not along whole edges, so that isn't happening.
- `min-w-0` effects: F-06.
- Long player names at 375px: these wrap at spaces and stay readable. The real wrapping problem is the tables' layout mode (F-03).
- Test infra: `playwright.config.ts:5` sets `fullyParallel: true` against `pnpm dev` (`:17`). The "Unexpected end of JSON input" compile race predates M2 and lives in a file the plan bars. F-02 makes the race fail loudly instead of passing silently.
- Out of scope, for the backlog: `/history/2025` (`src/app/history/[year]/page.tsx`) has no `<h1>`. Its top heading is an `h2` at `:112`.

## Findings

### F-01: The wrapper's `rounded-lg` clips the table's square corners, so the 1280px manager page is not pixel-identical — should-fix
- Files: src/components/ScrollTable.tsx:20; the tables at src/app/managers/[franchiseId]/page.tsx:44, :193, :262; plan step 1
- Behavior: Each table has `border-collapse rounded-lg overflow-hidden`. With `border-collapse: collapse`, CSS Backgrounds 3 §5.3 lets browsers ignore `border-radius` on the table, and Chromium does ignore it, so before M2 the cards were drawn with square corners **(not run, inferred)**. The new wrapper has `overflow-x: auto` plus `rounded-lg`. A scroll container clips its content to its own rounded padding box, so the table's square corners now get cut to an 8px arc. The gold `/30` border lines stop short of each corner, and no curved border is drawn there. That's a visible change in principle, but too faint to notice at 100%.
- Evidence: Claude's diff: 147 px, all at x=80–100 and x=1180–1200, rows 1100–2085. The content edges at 1280 are x=88 and x=1192 (`max-w-6xl` = 1152px, centred, minus `px-6`). The page has 4 tables, so 16 corners at about 9 px each. That's roughly the area outside an 8px-radius arc (8² × (1 − π/4) ≈ 13.7 px, fewer after antialiasing). No pixel differs along the straight edges, so this is corner clipping only.
- Fix: Remove `rounded-lg` from the wrapper: `className="max-w-full overflow-x-auto"` (plus the focus classes). A square clip at the wrapper's edge leaves the table untouched, so 1280 should match pixel for pixel. Claude must re-run the 1280 manager-page diff and expect 0 px outside the footer date. Matching the radius won't help, because both are already 0.5rem; the table just doesn't draw its own. Moving the border, background and radius from the table to the wrapper (the `HeadToHeadMatrix.tsx:329` pattern) would give truly rounded cards, but that's a visible desktop change and needs the owner's sign-off. This means amending plan step 1. The plan prescribed `rounded-lg`, so the executor followed instructions.
- Depends on: none
- Status: open

### F-02: The overflow tests never check that the page rendered, so a compile error or a 404 passes as "no overflow" — should-fix
- Files: e2e/mobile.spec.ts:26-35
- Behavior: The test runs `page.goto(route)` and measures straight away. If the page didn't render, it's narrow and the test passes, whether the cause is a dev-server compile error, a Next error page, a 404 from a stale franchise id, or a page that hasn't hydrated yet. The test can't tell "fixed" from "didn't load". Claude already saw this happen: on the old code, run in parallel, 2 of the 4 manager tests passed because of "SyntaxError: Unexpected end of JSON input". Stale ids are a future risk: if a franchise id ever changes, the test silently turns into a 404 check.
- Evidence: Claude's parallel run on the old code; the spec source.
- Fix: Check the response, and on manager routes check the page's own heading:
  ```ts
  const res = await page.goto(route);
  expect(res?.status()).toBe(200);
  if (route.startsWith("/managers/")) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  ```
  Don't assert an `h1` on every route. `/history/2025` has none (see check 8), so a blanket check would fail for a reason that has nothing to do with M2. A per-route ready locator would also work. Re-verify fail-before on the old code with this guard in place: the 4 manager tests must still fail, and a broken page must now fail too, instead of passing.
- Depends on: none
- Status: open

### F-03: At 375px the `w-full` tables shrink to min-content before they scroll, so cells break at every space — should-fix
- Files: src/app/managers/[franchiseId]/page.tsx:62-64 (Pick), :44/:193/:262 (`w-full` tables)
- Behavior: An auto-layout table at `width: 100%` never goes below its min-content width. When min-content is wider than the box (the 7-column draft table: about 440px of min-content against 327px available, **not run**), every column gets its min-content width, so every cell wraps at every space. "Rd 1 (#3)" becomes up to 3 lines ("Rd" / "1" / "(#3)"), "Draft Night Grade" becomes 3 lines, and two-word player names become 2. The table still scrolls, so the acceptance criterion holds, but the Pick column is hard to read. Plan step 2 wants less scrolling, and wrapping helps with that, but splitting "Rd 1 (#3)" doesn't serve that goal.
- Evidence: source reading only. Claude didn't report a 375px screenshot of the tables.
- Fix: Take a 375px screenshot of one draft table first, to confirm. If confirmed, add `whitespace-nowrap` to the Pick `td` at `:62`. At 1280 that cell never wraps, so desktop stays pixel-identical. Whether to also stop wrapping in the headers is a design call for the owner. It would mean more scrolling. Don't switch the tables to `w-max`, because that changes desktop width.
- Depends on: none
- Status: open

### F-04: `tabIndex=0` makes every labelled table a tab stop, including on desktop where nothing scrolls — nit
- Files: src/components/ScrollTable.tsx:19
- Behavior: The page has 4 labelled wrappers, so a keyboard user at 1280 tabs through 4 focusable regions that do nothing. The plan asked for this, and it's the common static pattern (axe accepts it). Making the stop conditional needs a client component with a `ResizeObserver` to check `scrollWidth > clientWidth`, which is more code than the problem is worth.
- Fix: None needed for M2. Revisit only if `ScrollTable` spreads to pages with many tables.
- Depends on: none
- Status: open

### F-05: The region's `aria-label` repeats the table caption, so screen readers announce the name twice — nit
- Files: src/components/ScrollTable.tsx:18; page.tsx:43+45, :192+194, :261+263
- Behavior: NVDA and VoiceOver read "Best draft picks, region", then "Best draft picks, table". It's harmless and redundant.
- Fix (optional): add an `id` prop and use `aria-labelledby={id}`, with that `id` on the `<caption>`. It's a small API change, so it's best done when M3–M6 reuse the component.
- Depends on: none
- Status: open

### F-06: `min-w-0` on `StatCard` does nothing, and on the `h1` it doesn't stop a long unbreakable word from overflowing — nit
- Files: src/app/managers/[franchiseId]/page.tsx:302, :114, :136
- Behavior: In Tailwind v4, `grid-cols-2` / `sm:grid-cols-4` compile to `repeat(n, minmax(0, 1fr))`. With a `0` minimum track size, a grid item's automatic minimum width is already 0, so `min-w-0` on `StatCard` changes nothing. On the `h1` inside the wrapping flex row, `min-w-0` lets the box shrink below its longest word, but the word itself still overflows the box and adds to the page's scroll width. Today's data fits (Claude: 14/14 at 0px). The real fix for the banner was `flex-wrap`. A future long single-token value, such as a favourite-player name with no spaces in a 123px-wide card, or a long manager name in the 30px heading font, would bring overflow back. Neither change is harmful.
- Fix (optional, outside the plan's "min-w-0 / flex-wrap only" rule, so it needs a plan note): `break-words` on the `h1` (`:114`) and on the `StatCard` value `div` (`:304`). This changes nothing for current data at either width.
- Depends on: none
- Status: open

### F-07: Nothing on screen shows that a table scrolls sideways at 375px — nit
- Files: src/components/ScrollTable.tsx:20
- Behavior: The table's right edge is cut off by the wrapper with no fade or shadow. Mobile browsers show overlay scrollbars only while scrolling, so users may not notice that the Regrade and Draft Night Grade columns exist. The plan doesn't ask for an affordance.
- Fix: None for M2. If wanted later, a CSS-only scroll-shadow (background-attachment `local`/`scroll` gradients on the wrapper), checked at 1280 to make sure it's invisible there.
- Depends on: none
- Status: open

## Fix order

### Phase 1: F-01, F-02, F-03 (independent: wrapper clipping, test robustness, cell wrapping)
Then Claude re-runs: the gate; the 1280 manager-page diff (expect 0 px apart from the footer date); the new spec on the old code (4 manager tests fail) and the new code (pass); one 375px screenshot of a draft table.
--- UNLOCK POINT: M2 complete; F-04–F-07 are optional and have no dependents ---

## Verdict

PASS WITH FIXES (0 blockers, 3 should-fix, 4 nits)
