---
plan: P3
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free)
findings: F-03
depends_on_plan: P2 (needs correct per-week stat lines)
status: BLOCKED on owner decision Q1
---

# P3: Fill 2026 lineup points

## Decision needed (Q1). Do not start until the owner answers.

- **Option A (recommended):** `points = computePoints(statLinesFor(player, week), scoringRules2026)`, the one scoring function (AGENTS.md invariant #1). ESPN `appliedTotal` is a cross-check only: write a `data_gaps` row when |ours − ESPN| > 0.005.
- **Option B:** store ESPN `appliedTotal` from `mBoxscore&scoringPeriodId=W`.

## Context

- 2,216 rows for 2026 have `points IS NULL`. 2023–2025 rows are complete; don't touch them.
- `scripts/validate-scoring.mjs` already shows 2024 and 2025 recompute exactly. Its approach is the template, but it has an **inline copy** of `computePoints`. Don't add another copy. If P5 hasn't landed, import the engine by running this one script as `.ts` with `node --experimental-strip-types`.
- Positions: `computePoints` needs `position` for position-filtered rules. Take it from `players.position`. If it's `UNKNOWN`, **STOP and list the players**.
- Paginate reads (1000-row cap).

## Files

- Create `scripts/fill-lineup-points.ts` (Option A), or extend the sync (Option B).
- Edit `scripts/sync-espn.mjs`: after the stat lines step, fill points for the target weeks with the same function.

## Acceptance tests

1. Unit: for a fixture player-week (stat lines + 2026 rules taken from the DB, saved as JSON), `computePoints` equals ESPN's `appliedTotal` from the same archived payload.
2. SQL: `select count(*) from lineup_entries le join teams t on t.id=le.team_id join seasons s on s.id=t.season_id where s.year=2026 and le.points is null and le.week < <current week>` returns `0`.
3. SQL: for each final 2026 week and team, `sum(points) where is_starter` equals the matchup score within 0.01. Run it for weeks 1–12; list any mismatches.
4. `node scripts/compute-draft-grades.mjs --dry-run --year 2026` (add the flag if it's missing) shows non-null `season_points` for drafted players.

## Gate

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`, plus SQL 2–3.

## STOP and ask if

A starter-sum mismatch is more than 0.01 for any team-week. That's a scoring question, not a code question.


## Corrections from the test-plan review (2026-12-08). These OVERRIDE the steps above where they conflict.
1. **Fill every lineup row** (starters, bench and IR). `compute-draft-grades.mjs` sums ALL rows per player and silently skips nulls, so starters-only would corrupt 2026 grades. Acceptance: 2025 bench rows are non-null, and recomputing a 2025 sample through `computePoints` matches the stored values.
2. **Make test 2 runnable:** replace `<current week>` with `(select max(week) from matchups m join seasons s on s.id=m.season_id where s.year=2026 and m.is_final)`.
3. **Test 3 SQL (the most valuable check; it must return 0 rows for final 2026 weeks).** On 2026-12-08 it returned 0 mismatches for 2023–2025 and 120 for 2026 (12 weeks × 10 teams, all null):
   `select s.year, le.week, t.id, sum(le.points) filter (where le.is_starter) starter_sum, case when m.home_team_id=t.id then m.home_score else m.away_score end ms from lineup_entries le join teams t on t.id=le.team_id join seasons s on s.id=t.season_id join matchups m on m.season_id=s.id and m.week=le.week and t.id in (m.home_team_id,m.away_team_id) where s.year=2026 and m.is_final group by 1,2,3,m.home_team_id,m.home_score,m.away_score having abs(coalesce(sum(le.points) filter (where le.is_starter),0) - case when m.home_team_id=t.id then m.home_score else m.away_score end) > 0.01;`
4. **Zero vs null:** a starter with no stat lines computes to 0, which looks valid. For final weeks, list starters with zero `stat_lines` rows and STOP unless they're on bye. `data_gaps` columns are `scope, description, assumption` (no `week`), so use `scope='roster'` and put the week in the description.
5. **Make grading fail loudly:** change `compute-draft-grades` to fail (not skip) when any row of a final week has null points. `--dry-run --year` must be added; it computes in memory and prints JSON.


## Corrections from the Devin Opus review (2026-12-08). These OVERRIDE earlier steps where they conflict.
1. **Option A starts with a rule-coverage assert (M-05):** every 2026 `scoring_rules.stat_key` must be produced by the stat map. On 2026-12-08 there were 0 unmapped keys. STOP if any are.
2. **Test 1 fixtures:** at least one QB, one K and one D/ST player-week. This covers `pointsOverrides["16"]` and the 0/1 defense band flags.
3. **`compute-draft-grades --dry-run --year 2026`** must bypass the locked-only filter **in memory only**; it writes nothing.
4. **Starters with zero stat lines:** list them and always STOP. There's no bye data source to excuse them automatically.


## Owner decision (2026-12-08): Q1 = Option A. Compute with `computePoints`, and use ESPN `appliedTotal` only as the cross-check. This plan is unblocked once P2 lands.

