# M6: Swap Draft and Hall of Fame in the nav (owner request)

Owner: "after the mobile is done, we need to swap Draft and Hall of Fame on the top header". Worktree `.worktrees/mobile-m6`, base origin/main 5593831.
Executor: Devin SWE-2 High. Claude audits; a blind subagent verifies.

## Change (only these 2 files)
1. `src/app/layout.tsx` ~lines 75-81: reorder `NAV_LINKS` to History, H2H, Managers, Hall of Fame, Draft (swap the `/draft` and `/hall-of-fame` entries; keep hrefs and labels as they are). The desktop header, the phone menu (`<MobileNav links={NAV_LINKS} />`) and the footer all map this one array, so all three follow the new order. Change nothing else in the file.
2. `e2e/mobile.spec.ts`:
   - Line 3: change `NAV_LABELS` to `["History", "H2H", "Managers", "Hall of Fame", "Draft"]`.
   - Add a test in the "desktop (1280px)" describe, "header nav links are in the agreed order": go to `/`, read the text of the links in `header nav[aria-label="Main"]` that are visible (use `locator(...).getByRole("link")` and `allInnerTexts()`, trimmed), and `expect(...).toEqual(NAV_LABELS)`. If the header nav has a different accessible name, find it from layout.tsx and use that; it must pick the desktop link row, not the phone menu.
   - Add a test in the "mobile (375px)" describe, "menu lists links in the agreed order": open the menu (as the existing menu test does), read the visible link texts inside `#mobile-nav-panel`, and `expect(...).toEqual(NAV_LABELS)`.
   - Both new tests must fail on main and pass after the change.

## Hard rules
No `!`, `any` or casts. No other files. Claim both files with coord.py first. Never commit, stage, delete or switch branches. You can run only `py tools/agents/coord.py`; Claude runs all checks.

## Accept
- Desktop header, phone menu and footer read History, H2H, Managers, Hall of Fame, Draft.
- 1280 screenshots: the only differences from main are inside the header nav and the footer link list.
- Gate and full e2e pass; the 2 new tests fail on main.

## When done
`py tools/agents/coord.py send --as devin --to claude --type UPDATE --subject "M6 built" --what "<files changed>" --ask "Run checks" --by "No deadline"`, then `py tools/agents/coord.py handover --as devin --to claude src/app/layout.tsx e2e/mobile.spec.ts`
