---
plan: H1
audit: Dec 2026 design review (owner, 2026-12-14: "the home page looks the same as it was before")
executor: Devin, model swe-2-high (free)
depends_on_plan: none (main @ c2ef0b2 or later)
deadline: before the 2026 lock (~Jan 4-8) so the "This season" section is seen during the playoffs
status: approved by the owner 2026-12-14 ("Put the latest league champion under the league logo. everything else is fine")
mockup: https://claude.ai/artifact/32QpbYx4bQ6HufdnH1FNor (phone, regular season; merged in 2026-12-14 by Claude on the PC)
---

# H1: Home page that shows the current season and fits a phone

## Context you need (nothing else is assumed)
- Static export (Next.js 16, `output: "export"`). The site rebuilds only after a sync: Fri 6am ET, Mon 1am ET, Tue 1am ET (sync.yml triggers deploy.yml). So "live" means "as of the last sync". `getLastSuccessfulSyncAt()` in src/lib/data/league.ts gives that time; fall back to build time if it returns null.
- `src/app/page.tsx` (204 lines) today, top to bottom: logo (280px on phone), 2025 champion hero, championship banners, 9 full-size manager cards (champion left out), "2025 top finishers", Previous Champions, About. At 375px the page is about 4,750px tall, the manager cards take about 3,000px of it, and the 3 banners wrap 2 + 1 (each banner is w-28 = 112px; 3 x 112 + 2 x 12 gap = 360px > 343px content width).
- Nothing on the page is from 2026. DB as of 2026-12-14: season 2026 `is_locked=false`, 10 teams, `regular_weeks=14`, `playoff_teams=8`, weeks 1-13 final, week 14 has 5 matchups with `is_final=false`, `playoff_seed` null on every 2026 team (ESPN fills seeds after week 14). Standings leader: Lucas Grant 9-4.
- Season lifecycle the page must survive: (a) in-season: newest season unlocked with teams and matchups; (b) playoffs: same, with `is_playoff` matchups; (c) off-season: newest season locked, OR a 2027 row with zero teams (created on 2026 lock approval, P4c). In (c) the "This season" section is not rendered at all.
- Invariants: scoring is data, never code (show stored `home_score`/`away_score`, never recompute); 2023 is an archive season (nothing here touches it); no `any`, no `!`; ESPN reports an unplayed/in-progress week as 0-0, so never call a non-final game a win or tie.
- Coordination: work in worktree `.worktrees\home-h1` on branch `claude/home-h1` from latest origin/main; stage by name; do not commit (Claude commits after the owner OKs the screenshots).

## Files
- Create: `src/lib/home/thisSeason.ts` (pure helpers; it also becomes the ONE home of the standings order, see R-03 below), `src/lib/home/thisSeason.test.ts`, `src/components/home/ThisSeason.tsx`, `src/components/home/ManagerStrip.tsx`.
- Edit: `src/app/page.tsx`, `src/lib/data/league.ts` (add `getCurrentSeasonSnapshot`, ~after `getMostRecentCompletedSeason` ~line 200), `src/components/ChampionshipBanners.tsx` (width only), `e2e/home.spec.ts`, `e2e/mobile.spec.ts` (add home checks only if that file holds the 375px overflow helper), `src/components/SortableStandings.tsx` and `src/app/history/page.tsx` (replace their private `winPct` + record-then-PF sort with the shared helper; no other change).
- Do NOT touch: scripts/**, supabase/**, any sync/compute code, other pages, `NAV_LINKS`, globals.css theme tokens, the About text.

## Design (desktop 1280 / phone 375)
Order top to bottom:
1. Logo: `w-[200px] sm:w-[280px]` (was 280/333).
2. Reigning champion hero, compact: horizontal at sm+ (photo left, text right), height at 1280 <= 220px; phone keeps the stacked layout but with `py-6` (was `py-10`). Owner decision 2026-12-14: the latest league champion sits directly under the logo, ABOVE This season.
3. **This season** (new, only in states a/b). Eyebrow "2026 season", title "Week 14" (or "Playoffs, round 1" / "Semifinals" / "Championship" in playoff weeks, from the week's position after `regular_weeks`), small line "Updated Mon Dec 14, 1:04 AM ET" from the last sync. Two cards, side by side at lg (`grid lg:grid-cols-2 gap-6`), stacked on phone. Card style = the owner's highlight-card style: `rounded-lg border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800`, small uppercase eyebrow, ivory serif title, flat rows.
   - Card A "This week": one row per matchup: manager first names + each side's season record (e.g. 8-5) + team score; winner's score bold gold when `is_final`; a text chip per row: "Final" (gold), "In progress" (ivory/60, not final and either score > 0) or "Upcoming" (not final and 0-0: show "–" instead of scores, never 0.0-0.0). When the PREVIOUS week is final and this one is not, footer link "Week N recap →" to that week. When the whole week is final, footer link "Week 14 recap →" to `/recap/2026/14`.
   - Card B "Standings" (regular season) or "Playoff bracket" (playoff weeks):
     - Regular season: 10 rows: rank, manager name (link), W-L(-T), PF (1 decimal, right-aligned, `tabular-nums`). Draw a dashed gold divider under row `playoff_teams` (8) labelled "Playoff line" when seeds are null; when `playoff_seed` is set, show the seed instead of rank and drop the divider. Sort: wins desc, then ties desc, then PF desc. Footer link "Full standings →" `/history/2026`.
     - Playoff weeks: Card A shows the current week's winners-bracket games (seed, manager, score, chip). Card B becomes "Still alive" (teams in this week's winners-bracket games, by seed) and "Eliminated" (the other `playoff_teams` teams, with the round they went out), as in the mockup's note; footer link "Full bracket →" `/history/2026#playoffs`.
     - Footnote under the regular-season list (same words as /history/[year]): "Ordered by record, then points for. Not official seeding until the season ends."
4. Championship banners: one row at 375. Banner width `w-[calc((100%-1.5rem)/3)] max-w-28` inside a container capped to 3 per row on phone; unchanged look at desktop.
5. **Managers strip** (replaces the 9 big cards): every active manager INCLUDING the reigning champion (gold trophy marker on their avatar, `aria-label="Reigning champion"`). Each item: 64px round photo/initials + first name, links to the manager page. Layout: `grid grid-cols-5 gap-4` at sm+, `grid-cols-4` on phone (10 managers -> 3 rows). Accolade badges are removed here (they stay on /managers). Header keeps "All managers" link.
6. "2025 top finishers": render ONLY in off-season state (c) (it duplicates the champion hero during the season).
7. Previous Champions, About: unchanged.

## Acceptance tests (write first; must fail before the change)
Unit (`thisSeason.test.ts`, fixtures inline, no DB):
1. `currentWeek(weeks)` -> the LOWEST week that is not all final; if every week is final, the highest week; `[]` -> null. (Not "highest week with any matchup": ESPN may create later playoff weeks early, which would skip ahead.) 2026 fixture (weeks 1-13 final, 14 not) -> 14.
2. `gameStatus(row)` -> "final" when `is_final`; "in_progress" when not final and either score > 0; "upcoming" when not final and both scores 0 or null. `weekStatus(rows)` -> "final" only when every row is final. A 0-0 non-final row is never reported as a tie.
3. `seasonPhase({isLocked, teamCount, matchupCount})` -> "off" when locked, or teamCount 0, or matchupCount 0; otherwise "on".
4. `playoffRoundLabel(week, regularWeeks=14, playoffTeams=8)` -> 15 "Playoffs, round 1", 16 "Semifinals", 17 "Championship"; week <= 14 -> null.
5. `sortStandings` (win % with a tie = half a win, then PF desc, then team name) on the full 2026 fixture returns: Swift Like Taylor 9-4; Straight Outta Burrow 8-5 1749.58; Ik you ceedees nutz 8-5 1504.24; Meaty Men 8-5 1458.70; Kupp My Balls 7-6 1609.70; The McCaffreynators 7-6 1550.52; The Uncle Rico's 6-7; Its Allen The Hips 5-8; From The IR With Love 3-9-1 1351.92; Dashboarded 3-9-1 1338.28 (DB 2026-12-14). Ties: 8-5 with PF 1749.58 ranks above 8-5 with 1504.24 and 1458.70; a 3-9-1 team ranks above a 3-10.
6. `playoffLineIndex(rows, 8)` -> 8 when no seeds are set; null when any seed is set.
6b. R-03: after the change, `grep -rn "function winPct" src` lists only `src/lib/home/thisSeason.ts` and `src/lib/managers/summary.ts` (a different, rivalry win %); SortableStandings and history/page import the shared helper and their existing tests still pass.
e2e (`e2e/home.spec.ts`, against the production build):
7. While 2026 is unlocked: `[data-testid="this-season"]` visible, contains "2026 season", 5 rows in `[data-testid="week-matchup"]` (each with a chip reading Final, In progress or Upcoming), 10 rows in `[data-testid="standings-row"]` in the regular season with `[data-testid="playoff-line"]` after row 8. (Gate the test on the build data, like draft.spec.ts does for the 2026 lock note, so it flips cleanly after the lock.)
8. `[data-testid="manager-strip"] a` count = number of active managers (10), and exactly one has `[aria-label="Reigning champion"]`.
9. At 375x800: `document.documentElement.scrollWidth === 375`; the 3 banners share one row (equal `boundingBox().y`); `[data-testid="this-season"]` top < 1,300px; the champion hero sits between the logo and `this-season` (its `boundingBox().y` is smaller); whole page height <= 3,200px (today ~4,750). Tap targets >= 40px (existing mobile helper).
10. At 1280x900: Card A and Card B have equal `y` (side by side); champion hero height <= 220px.

## Steps
1. Branch + worktree. Check: `git log -1 --oneline` -> latest main.
2. Write the unit tests (1-6) and helpers in `src/lib/home/thisSeason.ts`. Check: `pnpm test src/lib/home` -> all pass (fail before helpers exist).
3. Add `getCurrentSeasonSnapshot()` to league.ts: newest season row; if `seasonPhase` is "off" return null; else return `{year, week, roundLabel, status, matchups:[{homeManager, awayManager, homeTeam, awayTeam, homeScore, awayScore, isFinal}], standings (getStandings), playoffTeams, lastSyncAt}`. Read-only queries; reuse `getStandings`, `getFormat`, `getPlayoffBracket`. Check: a temp script or test page prints week 14, 5 matchups, 10 standings rows; delete the temp after.
4. `ThisSeason.tsx` + `ManagerStrip.tsx`, then rewire `page.tsx` in the order above. Check: `pnpm build` (rm -rf .next/cache first) succeeds.
5. Banner width tweak. Check: screenshot at 375 shows one row.
6. e2e 7-10. Check: run against the production build (serve `out/`), not `next dev` (the dev server flakes on manager pages).
7. Screenshots at 375 (full page, inject `.site-header{position:static !important}`) and 1280 into `.agents\screens\home-h1\`. Send them to Claude BEFORE any commit; the owner reviews them as the mockup.

## Verification gate
pnpm typecheck && pnpm lint && pnpm test && pnpm build, then e2e against the build.
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules` and fix anything this change makes false (ROADMAP home-page items).

## STOP and ask if
- Any league rule beyond this plan is needed (tiebreakers, clinched/eliminated markers, byes): do not invent one.
- Any number on the page would need computing scores instead of reading stored ones.
- The playoff bracket rows for 2026 week 15 do not exist after the Tue sync, or seeds disagree with ESPN.
- The design needs a new color/token or a change outside the files listed.
- Page height at 375 cannot get under 3,200px without dropping a section (ask which).

## Done when
Unit + e2e + gate pass; 375/1280 screenshots sent; owner OKs the look; then commit + push `claude/home-h1`, Claude audits the diff, a blind subagent re-checks tests 7-10, Claude opens the PR and posts a merge card.
