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



## Execution context (Claude, 2026-12-10). Read this before starting; it OVERRIDES earlier sections where they conflict.

- **Work only in `C:\Users\MinusPC\CascadeProjects\ffw-p3`** (a git worktree on branch `claude/p3-lineup-points`, made from the latest `origin/main` at 4748897). Do NOT edit files in `C:\Users\MinusPC\CascadeProjects\Fantasy Football Website`; that checkout is stale. Claims still go through `py tools/agents/coord.py` in the main checkout, using repo-relative paths.
- **No database writes and no commits.** Your session can't run commands, so Claude runs every check. Write code and tests only.
- **DB as of 2026-12-10 12:45 UTC:** 2026 `lineup_entries` weeks 1-14 hold 2,388 rows, all `points IS NULL` (about 170 per week, 90 starters per week). `stat_lines` 2026 exist for weeks 1-13 (week 12: 838 rows, week 13: 778). Matchups for weeks 1-13 are final; week 14 is not.
- **The scoring function:** import `computePoints` from `src/lib/scoring/engine.ts`. `scripts/check-integrity.ts` is the working example of a `.ts` script run with `node --env-file=.env.local <file>.ts` (Node 24 strips types). Do NOT copy the engine and do NOT edit the inline copy in `validate-scoring.mjs` (that belongs to P5). Rule coverage (M-05): read the stat-key mapping from `src/lib/providers/espn/mappings.ts`. Don't duplicate it.
- **`scripts/fill-lineup-points.ts` must have a planning mode:** `--out <file>` computes every row for `--year 2026 --weeks 1-13` (default: all final weeks), writes `{ rows: [{ lineup_entry_id, week, team_espn_id, player_id, is_starter, points, espn_applied_total }], starterSums: [{ week, team_espn_id, ours, matchup_score, diff }], zeroStatStarters: [...], espnMismatches: [...] }` to the file, and writes NOTHING to the DB. Block writes there with `dryRunFetch` from `scripts/lib/sync-helpers.mjs` (non-GET requests to Supabase throw). Without `--out`, it updates `lineup_entries.points` only, by id, only for unlocked seasons (check `seasons.is_locked` and refuse a locked one), in batches.
- **The ESPN cross-check (`espn_applied_total`):** use the archived or fetched `mBoxscore&scoringPeriodId=W` (see `statRowsForWeek` in `scripts/lib/sync-helpers.mjs`; it already returns `appliedTotal`).
- **`sync-espn.mjs`:** after the stats step, call the same fill logic for the weeks it just synced. Put the logic in a module both can import. `sync-espn.mjs` is `.mjs`, so the shared fill module has to be importable from `.mjs`: either convert the sync call site to spawn the `.ts` script, or keep the shared module as `.ts` and run the sync with type stripping. Pick the smaller change, explain it in your UPDATE, and keep `pnpm typecheck` green.
- **`compute-draft-grades.mjs`:** add `--dry-run --year Y` (in memory, prints JSON, bypasses the locked-only filter in memory only), and fail loudly when a final week has null points (Correction 5).
- **Files you may edit or create:** `scripts/fill-lineup-points.ts`, a shared module under `scripts/lib/` (`lineup-points.ts`, plus its test `lineup-points.test.ts` with `// @vitest-environment node`), `scripts/sync-espn.mjs` (stats step call site only), `scripts/compute-draft-grades.mjs`, and fixtures under `scripts/lib/__fixtures__/p3/` (QB, K and D/ST player-weeks: stat lines, rules and ESPN appliedTotal; no member ids or names beyond player names).
- **Do NOT touch:** `src/**` (import only), migrations, `.github/**`, `validate-scoring.mjs`, other scripts.
- **STOP (send Claude a QUESTION)** on anything in "STOP and ask if" above, on any unmapped rule key, or if a design choice above doesn't fit the code.
- **When done:** release claims and send Claude an UPDATE listing files, test names and the exact commands Claude should run.


## Owner decision (2026-12-10 14:30 UTC). This OVERRIDES Correction 4 above and the Devin Opus review's item 4.
A starter with zero `stat_lines` in a final week scores 0 and is listed in the run log. It is no longer a STOP. An independent check on ESPN showed that all 33 such starters in weeks 1-13 were real zeros: 11 on bye, 19 inactive and 3 with no scoring stat. The hard STOPs that remain are a starter-sum mismatch over 0.01 and an UNKNOWN position.

## Result (2026-12-10)
- `sync-espn.mjs --backfill-stats` refreshed 2026 stat lines for weeks 1-13 (9,553 rows to 10,146; the old sync had missed late games) and filled points.
- 2,216 lineup rows in weeks 1-13 are filled, 22,484.78 points in total.
- SQL tests 2 and 3: 0 null rows in final weeks, and 0 starter-sum mismatches over 130 team-weeks.
- `compute-draft-grades --dry-run --year 2026`: 0 null final weeks. 158 of 160 picks have season_points; the other 2 never appeared in a lineup.
- `check-integrity.ts`: passed.
- Backups taken before the write are in `.agents/backups/` (git-ignored): `stat_lines-2026-before-p3-2026-12-10.json` and `lineup_entries-all-before-p3-2026-12-10.json`.
