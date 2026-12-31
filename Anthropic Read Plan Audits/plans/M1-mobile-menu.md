---
plan: M1
audit: Mobile fix plan (Claude Doc https://claude.ai/artifact/Fqifyed5mESttCqM1ZukTg), 375px audit 2026-12-09
executor: Devin, model swe-2-high (free)
reviewer: Devin, Opus 5.5 (paid, owner-approved 2026-12-10), then Claude
depends_on_plan: none (main at 4748897 or later)
status: approved by owner 2026-12-10
---

# M1: Phone-friendly menu, plus the mobile e2e test

## Context you need (nothing else is assumed)
- At 375px the header nav (`src/app/layout.tsx` ~line 113, `<nav className="site-nav ... overflow-x-auto">`) is a sideways-scrolling row. "History" starts off-screen and "Hall of Fame" wraps onto 3 lines. Links render through `src/components/NavLink.tsx` (active page gets an underline).
- NAV_LINKS (layout.tsx ~line 74): History, H2H, Managers, Draft, Hall of Fame.
- At 375px, manager detail pages overflow the page by 185px (fixed later in M2). Every other page has 0px page overflow.
- Site is Next.js 16 static export (`output: "export"`), React 19, Tailwind v4. Anything interactive must be a `"use client"` component.
- Invariants: display-only change. No edits to scripts/, supabase/, src/lib/records/, src/lib/data/. No `!` non-null assertions, no `any`. Desktop (>= 768px) must look exactly as it does now.
- Coordination: check/claim files before editing; stage files by name; do NOT commit. Send Claude an UPDATE when done.

## Files
- Create: `e2e/mobile.spec.ts`, `src/components/MobileNav.tsx`
- Edit: `src/app/layout.tsx` (header only), `src/app/globals.css` only if a style can't be done with Tailwind classes
- Do NOT touch: everything else, including `src/components/NavLink.tsx` behaviour on desktop, `playwright.config.ts`, any data code.

## Acceptance tests (write first)
`e2e/mobile.spec.ts`, using `test.use({ viewport: { width: 375, height: 812 } })`, baseURL from playwright.config.ts (dev server, routes without .html):
1. For each of `/`, `/history/2025`, `/h2h`, `/managers`, `/managers/9c8b9b54-5487-4186-857d-ab2a36e494ad`, `/draft`, `/hall-of-fame`: `document.documentElement.scrollWidth <= window.innerWidth`.
   - Expected NOW: fails only for the manager page (185px). Mark that one case `test.fixme` with a comment "fixed in M2" so the suite is green after M1. All others pass.
2. Menu: at 375px, a button with accessible name "Menu" is visible and has `aria-expanded="false"`. Clicking it sets `aria-expanded="true"` and shows 5 visible links named History, H2H, Managers, Draft, Hall of Fame. Clicking "H2H" navigates to `/h2h` and the panel closes (`aria-expanded="false"`). Pressing Escape with the panel open closes it.
   - Expected NOW: fails (no Menu button).
3. Desktop: at 1280 x 800, the Menu button is not visible and all 5 nav links are visible in the header.

## Steps
1. Write `e2e/mobile.spec.ts` as above. Check: `pnpm test:e2e e2e/mobile.spec.ts` -> menu tests fail, overflow tests pass except the fixme'd manager case.
2. Create `src/components/MobileNav.tsx` ("use client"): props `links: {href: string; label: string}[]`. Renders a 44x44px button (`aria-label="Menu"`, `aria-expanded`, `aria-controls="mobile-nav-panel"`, three-line icon that becomes an X when open), and a panel `id="mobile-nav-panel"` absolutely positioned full width under the header, background matching the header (burgundy), each link a block row at least 48px tall, gold underline/accent on the current route (use `usePathname`). Close on link click, on Escape, and when `usePathname()` changes. Whole component wrapped in `md:hidden`.
3. In `layout.tsx`, add `hidden md:flex` to the existing `<nav className="site-nav ...">` so desktop is unchanged, and render `<MobileNav links={NAV_LINKS} />` in the header next to it. Keep the brand link as is. Check: header bar (the `h-16` div) is 64px at 375px; the `<header>` element is 65px including its 1px bottom border, unchanged from before (amended 2026-12-10 after audit F-02; desktop must not change).
4. Check: `pnpm test:e2e e2e/mobile.spec.ts` -> all pass (manager case fixme).
5. Screenshots: build, serve out/, capture header at 375 (closed and open) and full home page at 1280, before and after. The 1280 shots must match.

## Verification gate
pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e
grep -rn "mobile" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules   (fix anything now false)
git diff --quiet AGENTS.md || git checkout AGENTS.md   (next dev appends to it)

## STOP and ask the owner if
- Desktop header changes in any visible way.
- Any change outside the listed files seems needed.
- A test can only pass by weakening it.

## Done when
Tests 1-3 pass, the gate passes, before/after screenshots saved, UPDATE sent to Claude (files changed, overflow numbers before/after, screenshots paths). Nothing committed.
