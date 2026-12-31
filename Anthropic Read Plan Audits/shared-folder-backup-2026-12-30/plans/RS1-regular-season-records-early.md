---
plan: RS1
audit: owner request 2026-12-15 ("now that the regular season is over, make sure the regular-season records are updated")
executor: Devin, model swe-2-high (free)
depends_on_plan: PO1 (merged, PR 49), because week 15 must be stored as playoffs first
deadline: none (next records run is the next sync)
status: approved in principle by owner 2026-12-15 (card "Count them now"); diff review pending
---

# RS1: Count a season's regular-season records once its regular season is final, without waiting for the lock

## Context you need (nothing else is assumed)
- `scripts/compute-records.mjs` runs after every sync. `loadIncludedSeasons()` (~line 356) splits seasons into `weeklyEligible` (every season not `exclude_from_alltime`) and `completed` (`is_locked = true`). Single-week categories use `weeklyEligible`. **Every other category uses `completed` only**: season totals, margins, streaks, luck, schedule, career W-L and win %, the per-season leaderboards and the per-season pages.
- 2026 is unlocked (the lock comes in early January after week 17), so none of 2026's finished regular season counts yet. Owner decision 2026-12-15: count it now. **Playoff categories still wait for the lock.**
- Live DB as of 2026-12-15: 2026 has `regular_weeks = 14`, and weeks 1-14 are 70 matchups, all `is_final`, `is_playoff = false`. Week 15 is 5 playoff rows (4 winners, 1 losers_consolation), not final.
- The site re-derives some of this at build time in `src/lib/data/records.ts`: `getIncludedSeasonYears` (~line 99, which per-season record pages exist), `getAllTimeLeaderboards` (~line 354, top 5s, hidden if #1 disagrees with the stored record) and `getComputedRecords` (~line 452, career points, worst win %, lowest playoff run). **These must pick the same games as compute-records.mjs, or the top-5 lists get hidden.**
- Invariants: 2023 (`exclude_from_alltime`) never counts. No writes to locked seasons. No `!`, no `any`. Draft grades, accolades/champions, transaction activity and injury approximation stay locked-only (do not change them). Coordination: claim files, stage by name, **do not commit**.

## The rule (implement exactly this)
1. A season is **regular-complete** if it is locked, OR all of the following hold: it has at least one matchup in week `regular_weeks`, and every matchup with `week <= regular_weeks` is `is_final` with non-null scores.
2. Season-total game pool = for each non-excluded season: its regular-season games if it is regular-complete, plus its winners-bracket playoff games **only if it is locked**.
3. Pass that pool everywhere `completedGames` goes today. Every consumer already splits by `isPlayoff`, so regular categories pick up 2026 and playoff categories don't.
4. Per-season record pages and `computeAndStorePerSeason` years = regular-complete seasons. For an unlocked season, the playoff `season_high_score`/`season_low_score` rows simply come out empty.

## Files
- Create: `src/lib/records/seasonPools.ts` (pure: `isRegularComplete(season, matchups)` and `seasonTotalGames(games, { regularCompleteYears, lockedYears })`). Create `scripts/lib/season-pools.mjs`, a line-for-line JS mirror (the repo's existing pattern for scripts). Create `src/lib/records/seasonPools.test.ts`, which tests **both** files against the same fixtures.
- Edit: `scripts/compute-records.mjs` (`loadIncludedSeasons`, `main`, header comment ~lines 25-31), `src/lib/data/records.ts` (the three functions above).
- Do NOT touch: `src/lib/scoring/engine.ts`, `src/lib/records/engine.ts` and `leaderboards.ts` logic, `src/lib/data/accolades.ts`, draft grading, the sync, migrations, workflows, any locked-season data.

## Acceptance tests (write first; must fail before the change)
1. `isRegularComplete`: locked season -> true; unlocked with 70/70 final regular games -> true; unlocked with one regular game `is_final=false` -> false; unlocked with no week-14 games yet -> false.
2. `seasonTotalGames`: an unlocked regular-complete season keeps its regular games and drops its playoff games; a locked season keeps both; a season that isn't regular-complete contributes nothing.
3. The JS mirror gives identical output to the TS function on every fixture.

## Expected numbers after a records run (live DB, 2026-12-15, read-only checks)
- Highest Scoring Season: stays Brent Morgan 2025, 1936.80. 2026 Lucas Grant 1925.78 enters the top 5 at #2.
- Lowest Scoring Season: **new record**, Zack Gallman 2026, 1436.94 (was Trevon Benjamin 2024, 1462.34).
- Most Regular-Season Wins: Brent Morgan 29 (was 22).
- Highest Scoring Playoff Run and every playoff single-season row: unchanged, with no 2026 rows.
- `/records/2026` builds, and the /records page shows its top-5 lists (no "disagrees with the stored record" warning in the build log).

## Steps
1. Tests first, then `seasonPools.ts` and the mirror. Check: `pnpm vitest run src/lib/records/seasonPools.test.ts`.
2. Wire into `compute-records.mjs`: log which seasons are regular-complete but unlocked. Check: `node scripts/compute-records.mjs` can't dry-run, so do NOT run it. Review the diff instead.
3. Wire into `records.ts` (three functions). Check: `pnpm typecheck`.
4. Update the header comment and any doc that says season totals wait for the lock (R-04 grep below, plus `grep -rn "in progress\|is_locked" AGENTS.md ROADMAP.md RUNBOOK.md`).

## Verification gate
`pnpm typecheck && pnpm lint && pnpm test && pnpm build` (build with `rm -rf .next/cache` first; it caches Supabase data). Then the R-04 docs grep:
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
A separate subagent checks that the new tests fail on the old code, aren't tautologies, and hold no secrets.

## After merge (owner approves by card)
Run the records step once: `gh workflow run sync.yml`. The sync is idempotent for weeks 13-15 and runs compute-records plus the rebuild. Then check the expected numbers above with read-only SQL.

## STOP and ask the owner if
- Any playoff record or any 2023 number changes.
- The build log shows a top-5 list hidden because it disagrees with the stored record.
- A change would need a migration or touch a locked season.

## Done when
Tests and the gate pass, the diff is staged (not committed), claims are released, and Devin sends an UPDATE with files changed and the gate output.
