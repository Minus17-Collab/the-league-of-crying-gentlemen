# MG1 audit (Claude, round 1)

Gate: typecheck 0, lint 0, build 0, e2e 35/35. vitest: 1 failed / 307.
I cross-checked all 14 list cards against each manager's detail page (Career Record, Best / Worst Finish, Championships): every number matches. Jacob Grant: Playoff Wins 0. Brent Morgan: "De'Von Achane & Josh Allen".

### F-01: the pickFavorites unit test expects the wrong order (blocker)
- Files: src/lib/managers/summary.test.ts (the {a:5,b:5,c:1} case)
- Behavior: the code sorts by display name, as the plan says. The fixture names are a="Josh Allen" and b="De'Von Achane", so the right answer is ["b","a"] (Achane before Allen), but the test expects ["a","b"]. The code is correct; the test is wrong.
- Fix: in that case, expect `["b", "a"]` and add a comment saying it is sorted by name, not by id. Do not change summary.ts.
- Depends on: none. Status: open

### F-02: the two detail-page e2e tests fail on main for the wrong reason (should-fix)
- Files: e2e/managers.spec.ts (`gotoManager`)
- Behavior: `gotoManager` finds the card by `data-testid="manager-card"`, which does not exist on main. On main the Jacob and Brent tests time out at 30s, instead of failing on the value they check (Playoff Wins "2" vs "0", one favorite vs two).
- Fix: find the link by href and name, which works on both old and new markup: `page.locator('a[href^="/managers/"]').filter({ hasText: name }).first()`. Keep the rest. (Name matching is case-insensitive in Playwright, which matters because the data says "jacob grant".)
- Depends on: none. Status: open
