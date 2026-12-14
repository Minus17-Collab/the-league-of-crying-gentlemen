---
plan: RC1
audit: Dec 2026 design review (owner, 2026-12-14: "let's update it")
executor: Devin, model swe-2-high (free)
depends_on_plan: H1 (merged, PR 43). Coordinate with FX1 (motion effects thread): RC1 must not touch globals.css, RecordCard.tsx, AccoladeBadges.tsx or ChampionshipBanners.tsx.
deadline: before week 15 final (~Dec 22) so the first playoff recap uses it
status: draft, awaiting owner approval
---

# RC1: Weekly recap pages that read like a game-day write-up

## Context you need (nothing else is assumed)
- Route: `src/app/recap/[year]/[week]/page.tsx` (139 lines). Static params = every season except 2023 (archive; it has never had recaps and keeps none), weeks where every matchup `is_final`.
- Today the page is: a plain title "Week N, YYYY Recap", 4 grey stat cards (Highest Scorer, Biggest Blowout, Closest Game, Unluckiest Loss), then matchup cards with team names, scores and a "Regular"/"Playoff" tag. No navigation, no manager names or photos, no player stats, no link back to the season. It does not use the owner's card style.
- Data: `getWeekRecap(year, week)` in src/lib/data/league.ts (~line 1214) returns matchups (team = franchise display name), the 4 awards. `matchups.playoff_bracket` is "winners" / "winners_consolation" / "losers_consolation" / null. `lineup_entries` (team_id, week, player_id, slot_code, is_starter, points) has stored points for every rostered player-week, 2024-2026 (2026 weeks 1-13 checked against ESPN 130/130). `players.full_name`, `players.position`.
- Owner's card style (H2H highlight cards): `rounded-lg border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800`, small uppercase eyebrow ("Hall of glory" / "Hall of shame"), ivory serif title, flat rows. Shame cards use the same frame with a burgundy eyebrow.
- Invariants: scoring is data, never code (only sum/compare stored `points`, never recompute from stats); 2023 stays excluded; no `any`, no `!`; ESPN reports unfinished games as 0-0, so only `is_final` rows count.
- Coordination: worktree `.worktrees\recap-rc1`, branch `claude/recap-rc1` from latest origin/main; stage by name; no commit until the owner OKs the screenshots.

## Files
- Create: `src/lib/recap/summary.ts` (pure helpers), `src/lib/recap/summary.test.ts`, `src/components/recap/RecapMatchupCard.tsx`, `e2e/recap.spec.ts`.
- Edit: `src/app/recap/[year]/[week]/page.tsx`, `src/lib/data/league.ts` (extend `getWeekRecap`: add franchiseId + managerName + teamName per side, `playoffBracket`, each team's record AFTER this week, and per-team starter/bench points).
- Do NOT touch: scripts/**, supabase/**, globals.css, RecordCard.tsx, AccoladeBadges.tsx, ChampionshipBanners.tsx, home page files, the 2023 exclusion.

## Design (desktop 1280 / phone 375)
1. **Header:** breadcrumb "History › 2026 › Week 14" (links to /history and /history/2026). Eyebrow "2026 · Regular season" or the playoff round label (`playoffRoundLabel` from src/lib/home/thisSeason.ts: "Playoffs, round 1" / "Semifinals" / "Championship"). Title "Week 14 recap" in Cinzel. Prev/next week links ("‹ Week 13", "Week 15 ›"), only to weeks that exist in `getSeasonWeeks`; disabled text at the ends.
2. **Headline strip (top game):** for the Championship week, a champion banner: winner's photo, "2026 Champion", final score. Otherwise the week's highest-scoring team: photo, manager, score, "Top score of the week".
3. **Awards grid** in the owner's card style (2 columns on phone, 3 at lg). Hall of glory: Top Score, Biggest Blowout, Top Player (highest-scoring STARTER: player name, position, points, manager). Hall of shame: Unluckiest Loss (highest score in a loss), Lowest Score, Bench Blunder (most points left on the bench by one team: sum of non-starter, non-IR `points`; show "X pts on the bench" and the bench's best player). Each award shows manager names, not just team names.
4. **Matchups:** one card per game, owner's card style. Each side: 40px photo/initials, manager name (link to /managers/[id]), team name small, score (tabular-nums), record after the week ("9-5"). Winner side gold, loser ivory/60. Under the scores: "Lucas by 12.4" or "Tied". Tag: "Winners bracket" / "Consolation" for playoff weeks; no tag in the regular season. In playoff weeks, winners-bracket games come first.
5. **Footer links:** "Full 2026 standings →" /history/2026, and "All 2026 recaps →" /history/2026#recaps.

## Acceptance tests (write first; must fail before the change)
Unit (`summary.test.ts`, inline fixtures, no DB):
1. `recordAfterWeek(games, franchiseId, week)` counts only final regular-season games with week <= N; ties count as ties; playoff games are not counted.
2. `topStarter(entries)` returns the max-points row with `is_starter` true; bench rows are ignored even when higher; null points are skipped; ties pick the first by player name (stable, deterministic).
3. `benchPoints(entries)` sums non-starter rows excluding slot_code "IR"; nulls count as 0; returns the bench's best player.
4. `lowestScore(matchups)` ignores non-final rows; a 0-0 non-final game is never the lowest.
5. `orderMatchups` puts winners-bracket games first in playoff weeks; regular weeks keep input order.
6. `weekNav(weeks, week)` -> {prev, next}; ends return null.
DB check (read-only, record the numbers in the PR): for 2026 week 13, Top Player, Bench Blunder and each team's record after the week, compared with SQL on lineup_entries/matchups.
e2e (`e2e/recap.spec.ts`, against the production build):
7. /recap/2026/13: breadcrumb links to /history/2026; `[data-testid="recap-matchup"]` count = 5; each has 2 `[data-testid="recap-record"]` matching /^\d+-\d+(-\d+)?$/; 6 award cards `[data-testid="recap-award"]`.
8. /recap/2024/1 has no "‹ Week" prev link; /recap/2026/13 has a next link only if week 14 is final at build time (gate on data like draft.spec.ts does).
9. /recap/2023/1 still returns 404 (archive).
10. At 375x800: no horizontal overflow (`scrollWidth === 375`); award cards in 2 columns; matchup card scores not clipped (each score's boundingBox inside its card). At 1280: awards in 3 columns.

## Steps
1. Worktree + branch from origin/main. Check: `git log -1 --oneline`.
2. Unit tests 1-6, then `src/lib/recap/summary.ts`. Check: `pnpm test src/lib/recap` passes (failed before).
3. Extend `getWeekRecap` (one extra lineup_entries query filtered by the week's team_ids and `week`; page past 1000 rows with the existing fetchAllRows helper). Check: temp script prints 2026 wk 13 numbers matching your SQL; delete it.
4. `RecapMatchupCard.tsx`, then rewrite page.tsx per the design. Check: `rm -rf .next/cache && pnpm build` passes and builds the same number of recap pages as main (count `out/recap/**/*.html` before and after).
5. e2e 7-10 against `out/` served statically (not `next dev`).
6. Full-page screenshots (inject `.site-header{position:static !important}`) at 375 and 1280 for /recap/2026/13 and /recap/2025/17 (a championship week) into `.agents\screens\recap-rc1\`. Send to Claude before any commit; the owner reviews them.

## Verification gate
pnpm typecheck && pnpm lint && pnpm test && pnpm build, then e2e against the build.
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`; fix anything this change makes false.

## STOP and ask if
- Any number would need recomputing fantasy points instead of summing stored `points`.
- A week's starter total disagrees with its matchup score by more than 0.05 (data problem, not a display problem).
- The 2025 championship week's bracket rows don't identify a single winners-bracket final.
- A change is needed in any Do NOT touch file.

## Done when
Unit + e2e + gate pass; screenshots sent; owner OKs the look; commit + push `claude/recap-rc1`; Claude audits the diff, a blind subagent re-checks tests 7-10; Claude opens the PR and posts a merge card.
