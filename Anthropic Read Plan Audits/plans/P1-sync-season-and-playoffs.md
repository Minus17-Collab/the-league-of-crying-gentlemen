---
plan: P1
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free)
findings: F-01, F-07, F-09, F-12, F-13
deadline: before NFL week 15 (Thu Dec 17, 2026)
status: draft, awaiting owner approval
---

# P1: Sync season resolution, championship flag, honest run logging

## Context you need (read this, nothing else is assumed)

- Repo: Next.js static export + Supabase. The ESPN sync is `scripts/sync-espn.mjs`, run by `.github/workflows/sync.yml`.
- 2026 season: 10 teams, 14 regular weeks, 8 playoff teams, 1-week rounds. Playoffs are weeks 15–17, and **week 17 is played in January 2027**.
- Invariants you must not break (AGENTS.md):
  - Never mutate a season where `seasons.is_locked = true`.
  - No hardcoded league values (weeks, team counts). Read them from the `seasons` row.
  - No `any`, no `!`, no `@ts-ignore`.
- Coordination: run `py tools/agents/coord.py check --as devin <files>` and then `claim` before editing. Stage files **by name**. **Do not commit.** The owner reviews first.

## Files

- Edit: `scripts/sync-espn.mjs`, `.github/workflows/sync.yml`.
- Create: `scripts/lib/sync-helpers.mjs` (pure functions, no I/O) and `scripts/lib/sync-helpers.test.ts` (Vitest).
- Do NOT touch: `src/lib/scoring/engine.ts`, any migration, any `src/app` page.

## Acceptance tests (write these first; they must fail before the change)

In `scripts/lib/sync-helpers.test.ts`:
1. `pickSyncSeason([{ year: 2026, is_locked: false }])` returns the 2026 row.
2. `pickSyncSeason([{ year: 2026, is_locked: false }, { year: 2027, is_locked: false }])` returns **2026**: the **oldest** unlocked season, so a pre-created 2027 row can never skip the 2026 final. `pickSyncSeason([{ year: 2025, is_locked: true }])` throws "no unlocked season".
3. A source guard test reads `scripts/sync-espn.mjs` as text and expects no match for `/getFullYear\(/`. This is the real regression test for F-01, because `main()` runs at import and can't be unit-tested directly.
4. `championshipWeek({ regularWeeks: 14, playoffTeams: 8, periodLength: 1 })` returns `17`.
5. `championshipWeek({ regularWeeks: 14, playoffTeams: 6, periodLength: 1 })` returns `17` (6 teams = 3 rounds, with byes).
6. `flagChampionship(matchups, 17)` sets `isChampionship` only on `playoffBracket === "winners" && week === 17`. With only week-16 winners games present, none are flagged.

7. Cross-check against history (read-only, through the Supabase dashboard SQL editor or MCP): `select s.year, m.week from matchups m join seasons s on s.id=m.season_id where m.is_championship order by 1;` For each locked season, the week must equal `championshipWeek(...)` computed from that season's row. If any differ, **STOP and ask**.

Vitest's default include already picks up `scripts/lib/*.test.ts`. **Do NOT add an `include` to `vitest.config.ts`**: that replaces the default and silently drops every `src` test. `pnpm typecheck` also type-checks the test file, so the helper signatures must match the tests exactly.

## Steps

1. **Create the helpers** (pure, exported, JSDoc'd):
   - `pickSyncSeason(seasonRows)` returns the oldest row with `is_locked = false` and throws if there is none. It takes no clock.
   - `championshipWeek({ regularWeeks, playoffTeams, periodLength })` returns `regularWeeks + Math.ceil(Math.log2(playoffTeams)) * (periodLength ?? 1)`.
   - `flagChampionship(matchups, champWeek)` returns new objects with `isChampionship` set.

   Check: run `pnpm test`. Every acceptance test passes.
2. **Wire up season resolution** in `main()`:
   - Query `seasons` for `year, is_locked, regular_weeks, playoff_teams, playoff_matchup_period_length`. `year = pickSyncSeason(rows).year`. Then fetch `mSettings` for that year. ESPN echoes the requested year, so there's no meaningful mismatch check; don't add one.
   - Delete `new Date().getFullYear()` (line ~660) and the dead `year < new Date().getFullYear()` (line ~684).

   Check: `grep -n "getFullYear" scripts/sync-espn.mjs` returns nothing.
3. **Fix the championship flag:** replace the "last winners week" block (lines ~232-242) with `flagChampionship(out, championshipWeek(seasonRowValues))`. Pass the season row values into `getMatchups`.
4. **Make run logging honest** (F-09):
   - Remove the early success `logRun` (~774).
   - Wrap each step (`matchups`, `draft`, `rosters`, `stats`, `transactions`) to collect `{ step, ok, count, error }`.
   - At the end, log one row: `status` is `success` if all steps are ok, `partial` if some are, `failed` if none are. The `message` is JSON with this exact contract (P7 parses it): `{"season":2026,"week":13,"steps":[{"step":"transactions","ok":true,"count":9}]}`. Unit-test the builder.
   - In `logRun`, check the insert error and `console.error` it.
   - Exit non-zero on `partial` or `failed`, so Discord fires.
5. **Keep the raw archive** (F-12): in `sync.yml`, after the sync step, add `actions/upload-artifact@v4` with `name: espn-raw-${{ github.run_id }}`, `path: data/espn-raw/`, `retention-days: 90`, `if: always() && env.SKIP != 'true'`.
6. **Smaller fixes** (F-13): add `concurrency: { group: espn-sync, cancel-in-progress: false }` to `sync.yml`. Leave `occurred_at` as it is. Its fix needs a migration and is in P4.
7. **Dry-run guard:** add `--dry-run`, which runs every fetch and transform and logs the counts but writes nothing. Implement it as a write guard: in dry-run, a wrapper around the Supabase client throws on `insert/upsert/update/delete/rpc`. Add a unit test proving the guard throws, so "writes nothing" is enforced, not hoped for. Use it to verify locally:
   `node --env-file=.env.local scripts/sync-espn.mjs --dry-run`
   Expected: season 2026, current week ≥ 13, 5 matchups per week, `championshipWeek = 17`.

## Verification gate

```
pnpm typecheck && pnpm lint && pnpm test && pnpm build
grep -rn "getFullYear" scripts/sync-espn.mjs   # expect no output
grep -rn "not yet implemented\|UNVERIFIED" RUNBOOK.md ROADMAP.md   # report hits, don't fix (P9)
```

## STOP and ask the owner if

- ESPN `mSettings` has no `seasonId`, or it differs from the DB.
- Any step would need a migration or a change to `src/lib/scoring/engine.ts`.
- You're unsure what a league rule is (playoff format, byes).

## Done when

All 7 tests pass, the gate is green, and the dry-run output matches the expected values. You've written a summary listing the files changed, released your claims, and sent Claude an UPDATE. Nothing is committed.
