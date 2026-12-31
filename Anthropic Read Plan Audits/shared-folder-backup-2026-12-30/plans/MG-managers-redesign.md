---
plan: MG1 + MG2, Managers redesign
author: Claude (planner/auditor)
executor: Devin, model swe-2-high (free). Run MG1, then MG2, as two separate sessions.
auditor: Claude, plus a blind subagent (Devin weekly utilization >= 95%, so no Opus audit)
depends_on_plan: mobile M1-M6 (merged, main @ a8f6c56)
deadline: none
status: APPROVED. Owner asked for the Managers redesign on 2026-12-11.
---

# Managers redesign (MG1: list page + data fixes, MG2: manager detail page)

## Why
The Managers pages are the last high-traffic pages still in the old look. The list page uses heavy
burgundy cards with a gold name pill, and the detail page is a plain stack of tables. The owner wants
"professional, yet fun". The house style is the H2H highlight cards and the face-off panel
(src/components/HeadToHeadMatrix.tsx ~lines 58-88 and ~line 207). Copy those classes exactly.
Do not invent new colours.

Two data bugs are fixed on the way:
- **Playoff Wins counts consolation games.** `getManagerDetail` (src/lib/data/league.ts ~line 633)
  counts every `is_playoff` win. Jacob Grant shows "Playoff Appearances 0, Playoff Wins 2". Playoff
  wins must count only `playoff_bracket = 'winners'` games, the same scope as the Playoff Trips accolade.
- **Favorite Player ties.** The owner decided on 2026-12-11 that a tie shows both players. Brent
  Morgan is tied between Allen and Achane. Today the first name alphabetically wins.

## Invariants (repeat, do not skip)
- TypeScript strict: no `!` non-null assertions and no `any` (the lint bans both).
- Read-only. Nothing writes to Supabase. No migrations.
- Static export: pages render at build time and there is no client fetch.
- Keep ALL existing data on the detail page. Restyle and reorder it, but do not drop sections or columns.
- Phone (<768px) rules from the mobile work still hold: no sideways page overflow at 375px, every
  standalone control at least 40px tall (`max-md:min-h-10`), and tables scroll in `ScrollTable`.
  The existing e2e/mobile.spec.ts must keep passing unchanged, except for selectors this plan replaces.
- Coordination: work in worktree `.worktrees\managers-mgN` off latest origin/main, on branch
  `claude/managers-mgN`. Stage files by name. Commit and push only after the gate, the audit and the
  blind check pass.

## Style tokens (use exactly these)
- Card: `rounded-xl border border-gold-500/25 bg-charcoal-700 p-5 transition hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-lg hover:shadow-black/30`
- Eyebrow: `text-[11px] uppercase tracking-widest text-gold-400`
- Card title: `font-subheading text-lg text-ivory`
- Muted line: `text-sm text-ivory/60`. Numbers: add `tabular-nums`.
- Card link hint: `text-xs text-ivory/40 group-hover:text-gold-300`, text "View career →"
- Hero panel (detail page): `rounded-2xl border-2 border-gold-400/60 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 shadow-xl shadow-black/30`
- Section heading: keep `font-subheading text-lg tracking-wide text-gold-400`.

---

## MG1: list page + data fixes (one session)

### Files
Edit:
- src/lib/data/league.ts: `getManagers` (~line 197), the `playoffWins` block (~line 633), the favorite
  player block (~lines 690-717), and the `ManagerDetail` type (~line 99).
- src/app/managers/page.tsx (full rewrite of the markup, same data sources).
- src/app/managers/[franchiseId]/page.tsx: ONLY the Favorite Player StatCard (~line 157), so it
  renders the new array. MG2 restyles the rest.
- e2e/mobile.spec.ts: only if a selector it uses changes.

Create:
- src/lib/managers/summary.ts: pure helpers, no Supabase import.
- src/lib/managers/summary.test.ts
- e2e/managers.spec.ts

Do NOT touch: scripts/, supabase/, .github/, other pages, HeadToHeadMatrix.tsx, ScrollTable.tsx,
MobileNav.tsx, layout.tsx, globals.css (unless a token is truly missing; if so, STOP and ask).

### Steps
1. **Tests first.** In summary.test.ts, test these pure helpers:
   - `isWinnersBracketWin(m, teamIds)`: true only when `m.playoff_bracket === "winners"`, our team is
     home or away, and our score is strictly higher. Cases: winners win -> true; winners loss -> false;
     `losers_consolation` win -> false; `winners_consolation` win -> false; null score -> false;
     tie -> false.
   - `pickFavorites(starts: Map<string, number>, nameOf: (id) => string)` returns every player tied
     at the top start count, sorted by name. Cases: {a:5,b:3} -> [a]; {a:5,b:5,c:1} -> [a,b];
     empty -> [].
   - `careerTotals(teams)` sums wins, losses and ties, counts titles (final_rank === 1), and gives
     the best finish (minimum final_rank, null when none). Cases include a season with a null final_rank.
   Run `pnpm vitest run src/lib/managers` and expect failures (the module does not exist yet).
2. Implement summary.ts until the tests pass.
3. league.ts:
   - Add `playoff_bracket` to the matchups select in `getManagerDetail` and use `isWinnersBracketWin`
     for `playoffWins`.
   - Replace `favoritePlayer` with `favoritePlayers: Array<{ playerId; name; position; starts; seasons }>`,
     built with `pickFavorites`. Keep the same per-player fields. Update the type and the empty default
     (~line 532) to `[]`.
   - `getManagers`: also select `wins, losses, ties, final_rank` from teams, and return
     `record: { wins, losses, ties }`, `titles` and `bestFinish` per manager via `careerTotals`.
4. Detail page, Favorite Player card only: label "Favorite Player" when there is one player and
   "Favorite Players" when there are more. The value joins the names with " & " (for example
   "Josh Allen & De'Von Achane"). The sub line is `{position(s)} · {starts} starts each` for a tie,
   and keeps today's text for a single player.
5. **List page rewrite** (src/app/managers/page.tsx):
   - Header: h1 "Managers" (keep classes), then a tagline `text-ivory/75`:
     "Every gentleman who has ever cried in this league, and the receipts." Move the ESPN-membership
     sentence into `<Disclosure summary="How managers are tracked">` (the existing component).
   - Grid: `grid gap-4 sm:grid-cols-2 lg:grid-cols-3`, left-aligned. Remove the flex-wrap/center
     layout so the last row no longer sits as a centred orphan.
   - Each card is a `<Link className="group ... [card classes]" data-testid="manager-card">` holding:
     - Top row (`flex items-center gap-4`): `ManagerPhoto` (existing component, unchanged), then a column with:
       - Eyebrow: active = `Since {first season}`; retired = `{first}–{last} · Retired`
         (a single season shows just that year).
       - Title: the manager name.
     - Stat row (`mt-4 grid grid-cols-3 gap-2 text-center`). Each cell is a tiny eyebrow label plus a value:
       Record `W-L` or `W-L-T` (`data-testid="manager-record"`), Titles, and Best finish as an ordinal
       ("1st", "2nd", "3rd", "4th"...; "—" when null).
     - `AccoladeBadges` (size "sm"), left-aligned: add `[&_.accolade-badges]:justify-start` on the wrapper.
     - Hint line "View career →".
   - Retired section: same cards, plus `opacity-80 hover:opacity-100` on the card. Heading
     "Retired" stays `text-ivory/75`.
   - Order: keep alphabetical (the owner has not asked for a ranking).
6. e2e/managers.spec.ts (Playwright, both projects or explicit viewports):
   - /managers at 1280: 14 `manager-card` elements, each has a `manager-record` matching
     `/^\d+-\d+(-\d+)?$/`, and the first card's link goes to `/managers/<uuid>`.
   - /managers at 375: `document.documentElement.scrollWidth <= 375`.
   - Jacob Grant detail page (find his id from the list page by name, do
     NOT hardcode a guessed id): the "Playoff Wins" card shows `0`.
   - Brent Morgan detail page: the favorite card label is "Favorite Players" and the value contains " & ".
   Run these against main first and record that they FAIL (list cards and the fixes do not exist yet).
7. Gate (below) plus screenshots: /managers at 375 and 1280 (full page, inject
   `.site-header{position:static !important}`), saved to `.agents/screens/mg1/`.

### MG1 acceptance criteria
- 14 cards, in a 3-column grid at 1280, 2 columns at 640-1023, and 1 column at 375.
  No centred orphan card.
- Every card shows the record, titles and best finish. Brent Morgan shows Titles 1; Jacob Grant
  shows 3-11 and best finish 7th.
- At 375: 0px overflow and no control under 40px (the existing mobile tests pass).
- Jacob Grant Playoff Wins = 0. Brent Morgan's favorite card lists both tied players.
- No other page changes pixels at 1280 (compare /, /history/2025, /h2h, /hall-of-fame to main).

---

## MG2: manager detail page (one session, after MG1 is merged)

### Owner feedback from MG1 (2026-12-11), apply in MG2
- MG1 is merged as PR 36. Base MG2 on the latest origin/main, which already has src/lib/managers/summary.ts
  (isWinnersBracketWin, pickFavorites, careerTotals, ordinal, formatRecord) and `favoritePlayers`.
- Cards on this page (StatCards and the Owns/Nemesis cards) use the face-off red-to-black gradient:
  `bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800`, not flat `bg-charcoal-700`.
  The hero keeps the hero panel classes, which already use that gradient.
- A lone last card in a row is CENTERED, never left-aligned. Use `flex flex-wrap justify-center gap-4`
  with fixed card widths (as on the MG1 list page) instead of a CSS grid wherever a row can be
  partly full: the Career Summary StatCards and the Owns/Nemesis cards.

### Files
Edit: src/app/managers/[franchiseId]/page.tsx, src/lib/managers/summary.ts (+ test),
src/components/SeasonTrendSparkline.tsx (single-season case only), e2e/managers.spec.ts.
Do NOT touch: league.ts (except to import types), other pages, ScrollTable, globals.css.

### Steps
1. **Tests first** in summary.test.ts: `rivalryHighlights(rivalries, minGames = 3)` returns
   `{ owns, nemesis }`:
   - `owns` is the opponent with the best win % (ties count half) among those with at least minGames
     games. Ties break by more games, then by name.
   - `nemesis` is the worst win % by the same rules.
   - Either is null when nobody qualifies, and nemesis is null when it would be the same opponent as owns.
   Cases: empty -> both null; one qualifying opponent -> owns set, nemesis null; 2-0 (2 games) is
   ignored at minGames 3.
2. **Hero** replaces the old banner. Inside the hero panel classes:
   - Top bar (`flex items-center justify-between px-6 py-3 border-b border-gold-500/20`): the
     "All managers" link on the left, and prev/next manager links on the right (alphabetical, from
     `getManagers()`, wrapping around). Format: "← {name}" / "{name} →", with `max-md:min-h-10` on
     each link.
   - Body (`flex flex-col items-center gap-4 p-6 text-center md:flex-row md:text-left md:gap-8`):
     `ManagerPhoto`, then a column with:
     - Eyebrow: "Active · since 2023" or "Retired · 2024–2025".
     - h1 (keep the font-heading classes).
     - AccoladeBadges.
     - Four headline stats in `grid grid-cols-2 gap-3 md:grid-cols-4`: Record, Titles, Playoff
       trips, Best finish. Value `text-2xl font-semibold tabular-nums text-ivory`, label = eyebrow.
3. **Career Summary** keeps all remaining StatCards: Avg. Final Rank, Worst Finish, Playoff Wins,
   Players Rostered, #1 Overall Picks, Favorite Player(s). Stats already in the hero are not repeated.
   Restyle StatCard: eyebrow label, value `text-xl font-semibold tabular-nums text-ivory`, card
   `rounded-xl border border-gold-500/25 bg-charcoal-700 p-4`. The "Strongest position group" line
   stays.
4. **Season Trend:** when `points.length < 2`, SeasonTrendSparkline renders one sentence instead of a
   bar: "{year}: {points} points (league average {avg})" in `text-sm text-ivory/75`. Two or more
   seasons stay unchanged.
5. **Draft sections:** rename the headings and add eyebrows, matching the Hall of Fame:
   - Eyebrow "Hall of glory", title "Draft day steals" (bestDraftPicks).
   - Eyebrow "Hall of shame", title "Draft day regrets" (worstDraftPicks).
   Tables are unchanged (same columns, ScrollTable). The Disclosure stays under the first one.
6. **Rivalries:** above the table, up to two highlight cards in `grid gap-4 sm:grid-cols-2`:
   - Eyebrow "Owns", title "{opponent}", line "{W-L(-T)} · {games} meetings".
   - Eyebrow "Nemesis", same layout.
   Each card links to `/h2h` (no client state), with the hint "See the H2H page →". Hide a card when
   its value is null. The table stays and the caption text is unchanged.
7. e2e: on Brent Morgan's page at 1280, the hero h1 says "Brent Morgan", 4 hero stats are visible, and the
   prev/next links point to other `/managers/` URLs. At 375 there is 0 overflow. Jacob Grant's page
   shows the single-season sentence (no `svg` bar in the trend section). Record that each test fails
   on main.
8. Gate plus screenshots at 375 and 1280 for Brent Morgan, Jacob Grant and Xavier Faison, saved to
   `.agents/screens/mg2/`.

### MG2 acceptance criteria
- Every section that exists today is still there, and all table columns are unchanged.
- Hero at 1280: photo left, stats in one row of 4. At 375: stacked and centred, 2x2 stats, 0 overflow.
- Jacob Grant: no giant single bar. Prev/next links work and wrap around.
- Existing mobile e2e tests pass. Other pages show 0 pixel diff at 1280.

---

## STOP and ask (send Claude a note, do not guess)
- Any number on the page changes other than Playoff Wins (for example a record or a title count).
- Any change needed outside the listed files, or a new colour or token.
- Any lint rule you want to disable.

## Verification gate (each plan)
`pnpm typecheck && pnpm lint && pnpm vitest run --exclude ".agents/**" && pnpm build`, then
`pnpm test:e2e`. Report the real output.
Docs grep (R-04):
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Favorite Player\|playoff wins" -i AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
and fix anything made false.

## Report back to Claude
Files changed with +/- counts, the test names and whether each failed on main, the gate output,
screenshot paths, and any STOP item.
