# M1 audit: phone-friendly menu (Opus 5.5, read-only)

- Plan: `Anthropic Read Plan Audits/plans/M1-mobile-menu.md`
- Change audited: worktree `.worktrees/mobile-m1`, branch `mobile-m1`, base `origin/main` 4748897
- Inputs read: `.agents/m1-diff.txt`, `.agents/m1-layout-old.tsx`, `e2e/mobile.spec.ts`, `src/components/MobileNav.tsx`, `src/app/layout.tsx`, `src/components/NavLink.tsx`, `src/app/globals.css`, `eslint.config.mjs`, `playwright.config.ts`, `package.json`, the installed `eslint-plugin-react-hooks` (7.1.1) and `eslint-config-next` (16.4.6) sources, Devin's UPDATE D-20261210-132809.
- Method: I only read files. I ran no commands, tests, lint or builds. The e2e numbers below are Claude's (old code 4748897: 7 passed, 1 skipped, 2 failed; new code: 9 passed, 1 skipped; header 65px at 375px before; page overflow 0px everywhere except the manager page, 185px). A statement marked **(not run)** is inferred from source and needs Claude to confirm it.

## Summary

| # | Title | Severity |
|---|-------|----------|
| F-01 | `setOpen(false)` inside `useEffect` will fail `pnpm lint` (react-hooks/set-state-in-effect) | blocker |
| F-02 | The header-height check (<= 64px) can't pass as written; the header measures 65px before and after | should-fix (plan amendment) |
| F-03 | Escape (and link click) unmount the panel while it has focus, so focus drops to `<body>` | should-fix |
| F-04 | Gate, screenshots (step 5) and the R-06 subagent check weren't done by the executor | should-fix (process) |
| F-05 | `aria-controls` points at an id that doesn't exist while the menu is closed | nit |
| F-06 | Tests: weak closed-state assertions, the desktop test passes on old code, and overflow isn't checked with the panel open | nit |
| F-07 | Landmarks: the button sits outside any `nav`, and the panel's label "Mobile" doesn't match "Main" | nit |
| F-08 | Active-route logic is copied from `NavLink.tsx` (forced by the plan's file list) | nit |
| F-09 | `AGENTS.md` has an uncommitted change outside the plan's file list | nit |
| F-10 | The open panel covers the header's 1px gold bottom border | nit |

Counts: 1 blocker, 3 should-fix, 6 nits.

## Requirement-by-requirement check

| Plan requirement | Met? | Evidence |
|---|---|---|
| Create `e2e/mobile.spec.ts` with `test.use({ viewport: 375x812 })` | Yes | `e2e/mobile.spec.ts:9-10` |
| Test 1: scrollWidth <= innerWidth on 7 routes, manager page `test.fixme` "fixed in M2" | Yes | `e2e/mobile.spec.ts:5-7,12-22`; fixme at `:14` (conditional `test.fixme(cond, "fixed in M2")` inside the body is valid Playwright and reports as skipped, which matches "1 skipped") |
| Test 2: "Menu" button visible, `aria-expanded` false → true, 5 links visible, H2H navigates to `/h2h` and closes, Escape closes | Yes | `e2e/mobile.spec.ts:24-50` |
| Test 3: at 1280x800, no visible Menu button and all 5 links visible in the header | Yes | `e2e/mobile.spec.ts:53-64` (scoped to `navigation "Main"`) |
| `MobileNav.tsx`: `"use client"`, props `links: {href,label}[]` | Yes | `src/components/MobileNav.tsx:1,7` |
| 44x44 button: `aria-label="Menu"`, `aria-expanded`, `aria-controls="mobile-nav-panel"` | Yes | `MobileNav.tsx:26-32` (`h-11 w-11` = 44px) |
| Three-line icon becomes an X when open | Yes | `MobileNav.tsx:43-54` |
| Panel `id="mobile-nav-panel"`, absolute, full width under the header, burgundy background | Yes | `MobileNav.tsx:58-61`. It anchors to `<header>` because `sticky` is a positioned containing block and no ancestor in between is positioned (`layout.tsx:99-100`). The background is `bg-burgundy-900/95`, the same as the header. |
| Each link a block row >= 48px tall | Yes | `MobileNav.tsx:74` (`min-h-12` = 3rem = 48px) |
| Gold accent on the current route via `usePathname` | Yes | `MobileNav.tsx:8,65-67,75-76` (`border-gold-400`, plus `aria-current="page"` at `:72`) |
| Closes on link click, on Escape, and on `usePathname()` change | Yes, but see F-01 and F-03 | `:73`, `:15-22`, `:11-13` |
| Whole component wrapped in `md:hidden` | Yes | `MobileNav.tsx:25` |
| `layout.tsx`: `hidden md:flex` on the existing nav, render `<MobileNav links={NAV_LINKS} />` next to it, brand link unchanged | Yes | `src/app/layout.tsx:14,114,123`; brand link `:101-113` is byte-identical to old `:100-112` |
| Header height at 375px <= 64px | No, as written (see F-02) | Inner bar `h-16` = 64px plus `border-b` 1px = 65px |
| `globals.css` only if needed | Not touched (correct) | Not in the diff |
| No `!` and no `any` | Yes | See check (4) |
| Gate passes: typecheck, lint, test, build, e2e | Not proven; lint expected to fail (F-01) | Devin's UPDATE says it couldn't run the gate |
| Step 5: before/after screenshots, 1280 must match | Not done | No screenshot files in the worktree; Devin's UPDATE says it couldn't take them |
| Docs grep for "mobile" | Nothing now false | The only hit is `.devin/rules/verification-and-docs.md:15` (R-05 wording), still true |

## Cross-cutting checks

**(2) Do the tests fail on old code and pass on new?**
- Menu tests (`:24-41`, `:43-50`): they fail on the old code because there's no button (Claude: 2 failed) and pass on the new code. They aren't tautological: each one needs a real button, a real `aria-expanded` change, links scoped to `#mobile-nav-panel`, and a real navigation. The closed state is checked only through `aria-expanded`, which is what the plan wording asks for. F-06 suggests adding a check that the panel is hidden.
- Overflow tests: they pass on the old code. The plan says so ("Expected NOW: … all others pass"). They guard against regressions; they don't test M1's fix. The old bug was invisible to them, because the old nav had its own `overflow-x-auto`, so the page itself never overflowed. The panel is closed during these tests, so the full-width panel is never measured (F-06).
- Manager-page fixme: correct. The plan asked for it, the 185px overflow is real, and M2 owns the fix.
- Desktop test: it passes on the old code (Claude's 7 old passes = 6 overflow + desktop), so on the old code it proves nothing new. That's by design: it's a regression guard. It does catch the two likely mistakes in this change: a missing `md:hidden` (button visible at 1280) and a missing `md:flex` (links hidden). Weakness: `not.toBeVisible()` also passes when the button doesn't exist at all (F-06). It doesn't prove that desktop is pixel-identical; only step 5's screenshots can, and they weren't taken (F-04).

**(3) Desktop >= 768px unchanged.** By reading the source, yes. Old nav class string: `site-nav flex h-full min-w-0 flex-1 justify-end overflow-x-auto`. New one: `site-nav hidden h-full min-w-0 flex-1 justify-end overflow-x-auto md:flex`. Tailwind v4 emits responsive variants after base utilities, so `md:flex` overrides `hidden` and the computed `display` at >= 768px is `flex`, the same as before. The `MobileNav` wrapper is `display: none` at md+, so it creates no flex item and no extra `gap-8` space. The `<ul>`, the `<li>`s, `NavLink` and the brand markup are unchanged. The 640–767px band changes (it now shows the menu), and the plan allows that. Not confirmed by screenshot (F-04).

**(4) Type safety.** `MobileNav.tsx` and `mobile.spec.ts` contain no `!` assertions, no `any`, no `as` casts and no `@ts-` comments. `pathname?.startsWith` (`MobileNav.tsx:67`) uses an unneeded optional chain, because `usePathname()` returns `string` in the App Router. It's harmless and copied from `NavLink.tsx:8`.

**(5) Scope.** The tracked diff touches `src/app/layout.tsx` (header only: the import at `:14`, the nav class at `:114`, `<MobileNav>` at `:123`) and `AGENTS.md` (F-09). The new files are `e2e/mobile.spec.ts` and `src/components/MobileNav.tsx`. `NavLink.tsx`, `globals.css`, `playwright.config.ts`, `scripts/`, `supabase/` and `src/lib/**` are untouched.

**(6) Accessibility.**
- `aria-expanded`: yes (`:29`).
- `aria-controls` target: it exists only while open (F-05).
- Escape: closes the panel, via a window keydown listener that's attached only while open (`:15-22`). Focus is not managed (F-03).
- Focus on open: stays on the button. That's correct for a disclosure button. The panel comes right after the button in DOM order, so the next Tab reaches the first link, and Tab after the last link goes on into `<main>`. Keyboard reachability is fine.
- Focus on close via the button: stays on the button. Fine.
- Focus on close via Escape or link click: lost to `<body>` (F-03).
- Focus-visible: the button and the links both have `focus-visible:ring-2 ring-inset ring-amber` (`:32`, `:74`), which replaces the base `:focus-visible` outline in `globals.css:120-123`. Fine.
- `aria-current="page"` on the active panel link: yes (`:72`).
- Landmarks: F-07.
- Touch targets: the button is 44x44 and the rows are >= 48px tall and full width. Both meet WCAG 2.5.5 (44px) and the plan.

**(7) Lint and correctness risks.**
- Lint: F-01 (blocker).
- Stale state: `setOpen((prev) => !prev)` is a correct functional update. The Escape listener re-subscribes when `open` changes and cleans up after itself. There are no stale closures.
- Positioning: correct (see the table). Minor overlap with the header border (F-10).
- z-index: the panel sits inside the header's `z-40` stacking context. The highest z-index in page content is `z-10` (the sticky first column of `HeadToHeadMatrix.tsx:334,355`), so the panel paints above all content. The skip link's `focus:z-50` still paints above the header, as intended.
- Body scroll: not locked. The panel is about 240px tall (5 × 48px), well under the 812px viewport, and it's inside the sticky header, so it scrolls with the header. Acceptable; no fix needed.
- Clicking outside doesn't close the panel. Not in the plan; optional.
- If the window is resized from <768px to >=768px with the menu open, `open` stays `true` while the component is hidden, and the panel reappears when the window shrinks again. Harmless.

**(8) Header height.** See F-02.

## Findings

### F-01: `setOpen(false)` called synchronously inside `useEffect` will fail `pnpm lint` (react-hooks/set-state-in-effect) — blocker
- Files: src/components/MobileNav.tsx:11-13
- Behavior: The gate requires `pnpm lint` with zero warnings. `eslint-config-next` 16.4.6 spreads `eslint-plugin-react-hooks` `configs.recommended.rules` into its rules (`node_modules/eslint-config-next/dist/index.js:171`). In the installed react-hooks 7.1.1, `set-state-in-effect` is in the `Recommended` preset at severity Error (`cjs/eslint-plugin-react-hooks.production.js:18128-18137`). `validateNoSetStateInEffects` (`:46154-46244`) reports any setState called synchronously in the body of an effect function. `useEffect(() => { setOpen(false); }, [pathname])` is exactly that pattern. The Escape effect at `:15-22` is fine, because its `setOpen` runs inside an event callback. **(not run)**: I couldn't execute lint, so Claude must confirm with `pnpm lint`. Devin's UPDATE confirms the executor didn't run lint either.
- Evidence: source reading of the installed plugin, listed above. No other `useEffect`/setState pair exists in `src/**/*.tsx` (grep), so the repo has no prior case that passes lint.
- Fix: Derive "open" from the route so no effect is needed. This also makes the menu close on any route change, including back/forward:
  ```tsx
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  // toggle: setOpenOn(open ? null : pathname)   close: setOpenOn(null)
  ```
  Then delete the effect at `:11-13`. Keep the Escape effect as is (with F-03's focus return). The existing e2e tests still cover link-click and Escape closing.
- Depends on: none
- Status: open

### F-02: The header-height check (<= 64px) can't pass as written; the header measures 65px before and after — should-fix (plan amendment, no code change)
- Files: src/app/layout.tsx:99-100; plan step 3
- Behavior: The header is `<header class="… border-b …">` around `<div class="… h-16 …">`. That's 64px for the bar plus a 1px bottom border, 65px in total (Claude measured 65px at 375px on the old code). M1 doesn't change either element. The 44px button fits inside the 64px `items-center` bar, and the panel is absolutely positioned, so it doesn't add height. The expected height after M1 is still 65px **(not run)**. Getting to <= 64px would mean shrinking the bar or dropping the border, and both are shared with desktop, which the plan says must not change. The plan's own invariants make this check impossible.
- Evidence: class strings in old `m1-layout-old.tsx:98-99` and new `layout.tsx:99-100` are identical; Claude's 65px measurement.
- Fix: Amend the plan's check to "the header bar (the `h-16` div) is 64px; the header element is 65px including its border; unchanged from before". Claude should measure both after M1 to confirm. If the owner really wants <= 64px on phones only, use `h-[63px] md:h-16`. That's a visible mobile change, so it needs the owner's sign-off.
- Depends on: none
- Status: open

### F-03: Escape and link clicks unmount the panel while it has focus, so focus drops to `<body>` — should-fix
- Files: src/components/MobileNav.tsx:15-22, :57, :73
- Behavior: The panel is rendered only while `open` (`:57`). If a keyboard user tabs into the panel and presses Escape, the focused link is removed from the DOM and focus falls back to `<body>`. The next Tab starts from the top of the document (the skip link) instead of returning to the menu, which fails WCAG 2.4.3 (Focus Order). Clicking a link with the keyboard (Enter) does the same, though on navigation that matches ordinary multi-page behaviour and is less serious. Escape is the case that matters: the user didn't leave the page.
- Evidence: source reading. The plan doesn't specify focus, and the e2e tests don't check it.
- Fix: Put a ref on the button. In the Escape handler, call `setOpen(false)` (or `setOpenOn(null)` after F-01) and then `buttonRef.current?.focus()`. Optionally add an e2e assertion after Escape: `await expect(menuButton).toBeFocused()` (after tabbing into the panel first, so it fails without the fix).
- Depends on: F-01 (both change how the menu's open state is closed; apply F-01's state shape first)
- Status: open

### F-04: Gate, screenshots (step 5) and the R-06 subagent check weren't done by the executor — should-fix (process)
- Files: n/a (plan steps 4–5, Verification gate, `.devin/rules/subagent-verification.md`)
- Behavior: Devin's UPDATE D-20261210-132809 says: "Could not run pnpm gate, e2e, or screenshots". It doesn't mention a separate-subagent verdict, which R-06 requires. Claude has since run e2e (9 passed, 1 skipped). No `typecheck`/`lint`/`test`/`build` results exist for this change, and no before/after screenshots exist (none in the worktree). "Desktop looks exactly as it does now" therefore rests on source reading alone (check (3) above), and F-01 predicts that lint fails.
- Evidence: Devin's UPDATE text; a glob for `*screenshot*`, `screenshots/**` and `.agents/**/*.png` in the worktree returned nothing.
- Fix: After F-01 (and F-03 if accepted), Claude runs `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e`, builds and serves `out/`, and captures the header at 375 (closed and open) and the full home page at 1280, on both 4748897 and the change. The two 1280 shots must match.
- Depends on: F-01 (lint result depends on it)
- Status: open

### F-05: `aria-controls` points at an id that doesn't exist while the menu is closed — nit
- Files: src/components/MobileNav.tsx:30, :57-62
- Behavior: `aria-controls="mobile-nav-panel"` is always set, but `#mobile-nav-panel` is mounted only when `open`. While closed, the IDREF dangles. Most tools tolerate this when `aria-expanded="false"`, but it's technically an invalid reference, and some screen readers announce "controls" with no target.
- Fix: Always render the panel and toggle it with `hidden={!open}` (the `hidden` attribute removes it from layout and from the accessibility tree). This also fixes F-03's unmount problem for the Escape case, though returning focus to the button is still needed. The e2e tests keep working, because `toBeVisible` honours `hidden`.
- Depends on: none
- Status: open

### F-06: Tests: weak closed-state assertions, the desktop test passes on old code, and overflow isn't checked with the panel open — nit
- Files: e2e/mobile.spec.ts:40, :49, :58, :12-22
- Behavior: (a) "Panel closes" is checked only through `aria-expanded` (`:40`, `:49`). A regression that flips the attribute but leaves the panel showing would pass. (b) The desktop check `expect(button).not.toBeVisible()` (`:58`) also passes when no button exists at all (for example, if the label is renamed), so it can't tell "hidden by CSS" from "missing". It also passes on the old code, which is expected for a regression guard, but it shouldn't be counted as a fail-first test. (c) The overflow loop runs with the menu closed, so the new full-width panel (`inset-x-0`) is never measured for overflow, and the original bug (an inner scroller, not page overflow) is invisible to it.
- Fix: (a) Add `await expect(panel).toBeHidden()` after each close. (b) Use `await expect(btn).toHaveCount(1); await expect(btn).toBeHidden();`. (c) Add one test at 375px: open the menu, then assert `scrollWidth <= innerWidth`. Optionally also assert that every `#mobile-nav-panel` link's bounding box lies inside the viewport.
- Depends on: none
- Status: open

### F-07: Landmarks: the button sits outside any `nav`, and the panel's label "Mobile" doesn't match "Main" — nit
- Files: src/components/MobileNav.tsx:25, :58-60
- Behavior: Below 768px, `nav[aria-label="Main"]` is `display:none` (removed from the accessibility tree). While the menu is closed, the page has no primary navigation landmark, only "Footer", and the Menu button is a bare button in the banner. While open, the landmark is called "Mobile navigation", which describes the device rather than the purpose.
- Fix: Change the wrapper `<div>` at `:25` to `<nav aria-label="Main" className="flex items-center md:hidden">` and make the panel a plain `<div id="mobile-nav-panel">`. Only one "Main" nav is ever rendered at a time, because the other is `display:none`, so the desktop e2e locator (`getByRole("navigation", { name: "Main" })`) is unaffected.
- Depends on: none
- Status: open

### F-08: Active-route logic is copied from `NavLink.tsx` (forced by the plan's file list) — nit
- Files: src/components/MobileNav.tsx:65-67, src/components/NavLink.tsx:8
- Behavior: `pathname === href || (href !== "/" && pathname?.startsWith(href + "/"))` now exists in two places. If one copy changes (for example, for a trailing-slash export), the desktop and mobile active states drift apart. The plan barred touching `NavLink.tsx`, so the executor had no other choice.
- Fix (follow-up, not M1): extract `isActivePath(pathname, href)` into a small module, for example `src/components/nav-active.ts`, and import it in both files.
- Depends on: none
- Status: open

### F-09: `AGENTS.md` has an uncommitted change outside the plan's file list — nit
- Files: AGENTS.md (diff lines 1–18 of `.agents/m1-diff.txt`)
- Behavior: The diff adds the `<!-- BEGIN:nextjs-agent-rules -->` block, which `next dev` writes automatically. It could also have come from Claude's own e2e runs, since Playwright's `webServer` runs `pnpm dev`. The plan's gate says to revert it (`git diff --quiet AGENTS.md || git checkout AGENTS.md`), while the block's own text says reverting only brings it back. Either way it isn't part of M1.
- Fix: Don't stage `AGENTS.md` with M1 (stage the three M1 files by name). Whether to commit the block once, separately, so the tree stays clean is the owner's call.
- Depends on: none
- Status: open

### F-10: The open panel covers the header's 1px gold bottom border — nit
- Files: src/components/MobileNav.tsx:61
- Behavior: An absolute child's `top: 100%` is measured from the containing block's padding box, which ends at the inside edge of the header's `border-b`. The panel therefore starts on top of the 1px gold line, so while the menu is open the header loses its gold rule and the panel's own bottom border becomes the only one. The effect is cosmetic and visible only at 375px with the menu open. **(not run)**: confirm it in the step-5 "open" screenshot.
- Fix: Use `top-[calc(100%+1px)]`, or accept the look as is.
- Depends on: none
- Status: open

## Fix order

### Phase 1: F-01, F-02 (plan amendment), F-05, F-06, F-07, F-09
### Phase 2: F-03 (depends on F-01)
--- UNLOCK POINT: M1 files have no pending dependents once F-01 and F-03 land ---
### Phase 3: F-04 (Claude runs the gate, e2e and screenshots on the result)
### Later (separate change): F-08, F-10 (optional)

## Owner questions
1. F-02: should the height criterion read "64px bar, 65px header including the border", or do you want phones to be 1px shorter than desktop?
2. F-09: should the `next dev` AGENTS.md block be committed once on its own, or reverted after every dev run as the plan says?

## Verdict

**PASS WITH FIXES.** The feature matches the plan. Desktop markup is unchanged by source reading, the type-safety rules hold, and the scope is clean. The acceptance tests behave as the plan expects (the menu tests fail on old code and pass on new; the fixme is correct). Before merging, F-01 must be fixed, because the lint gate is expected to fail on it. F-03 should be fixed, and F-04's gate and screenshots must be run and recorded.
