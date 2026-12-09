---
plan: P2
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free)
findings: F-02, F-04, F-06, F-10
depends_on_plan: P1 (same file, so run after P1 is reviewed; behavior is independent)
deadline: before semifinal week (Thu Dec 24, 2026)
status: draft, awaiting owner approval (needs answer to Q2)
---

# P2: Stop data loss in the sync (transactions, stat lines, atomic writes, player links)

## Context

- The read-only DB state on 2026-12-08 is what the tests below are checked against:
  - 2026 has 9 transactions, all week 13.
  - Stat lines: weeks 1–12 have 628–794 each; week 13 has 79 (live).
  - 0 duplicate matchups.
- Invariants:
  - Locked seasons are read-only.
  - Migrations are **additive only**.
  - Run `pnpm db:types` after a migration.
  - Provider ids go only in `player_external_ids`.
  - Paginate every read that can exceed 1000 rows (PostgREST cap).
- Coordination: check and claim. Do not commit.

## Files

- Edit: `scripts/sync-espn.mjs`, `scripts/lib/sync-helpers.mjs` (+ test).
- Create migration `supabase/migrations/20261208000001_sync_natural_keys.sql`:
  - `alter table transactions add column external_id text;`
  - `create unique index transactions_season_external_uidx on transactions (season_id, external_id) where external_id is not null;`
  - `create unique index matchups_natural_uidx on matchups (season_id, week, least(home_team_id, away_team_id), greatest(home_team_id, away_team_id));`
  - A function `replace_week_rows(...)` per table, or a single `sync_replace_week(p_season uuid, p_week int, p_matchups jsonb, p_lineups jsonb)`, `language plpgsql security invoker`. It deletes and inserts **inside one transaction** and raises if the season is locked.
- Do NOT touch: the scoring engine, `src/app`, 2023–2025 rows.

## Acceptance tests (first)

1. Unit: `transactionKey(t)` returns `String(t.id)`. `buildTransactionRows(payloadWeek1, payloadWeek2)` keeps rows from both weeks, and the same ESPN id is never duplicated.
2. Unit: `statRowsForWeek(boxscorePayload, week)` returns only rows for `week`, not the first week found in `player.stats`. Fixture: a player with stats for weeks 11, 12 and 13 must give 3 distinct week outputs when called 3 times.
3. Unit: `buildPlayerLinkTuples(missingIds, rosterEntries)` returns `[{ id: <uuid>, externalId, row }]` with ids generated client-side. The ordering doesn't matter, so test with a shuffled input.
4. SQL (read-only, after the backfill, on Supabase): `select count(*) from transactions t join seasons s on s.id=t.season_id where s.year=2026` returns **more than 9**, and `count(distinct week)` returns **more than 1**.
5. SQL: running the sync twice in `--dry-run=false` against a **Supabase branch** (not prod) leaves row counts identical. This is the idempotency check.

## Steps

1. Write the migration. Apply it to a **Supabase branch first** (ask the owner to create one if none exists; don't apply it to prod yourself). Run `pnpm db:types`.
2. **Transactions:**
   - Fetch `mTransactions2` once per `scoringPeriodId` for weeks `1..currentWeek` on the first run (backfill, Q2), then for the target weeks only on later runs.
   - Upsert on `(season_id, external_id)`.
   - **Delete the season-wide delete** (old line ~564).
3. **Stat lines:**
   - For each target week, fetch `mBoxscore&scoringPeriodId=W`. Build rows with `statRowsForWeek`.
   - Replace that (year, week, source='espn') set atomically through the RPC, so stale keys disappear.
4. **Matchups and lineups:** switch the delete-then-insert to the RPC (one transaction per week).
5. **Player links:** generate UUIDs with `crypto.randomUUID()`, insert `players` with explicit `id`, then insert `player_external_ids` from the same tuples. Remove the reliance on the index-aligned `insertedPlayers[i]`.
6. Run the dry run against prod (reads only) and the full run against the branch. Record the counts in your summary.

## Verification gate

`pnpm typecheck && pnpm lint && pnpm test && pnpm build`, then acceptance SQL 4–5 on the branch.

## STOP and ask if

- ESPN returns 0 transactions for past `scoringPeriodId`s. ESPN may not serve history; report it rather than guessing.
- The migration would alter or drop an existing column.
- Any 2023–2025 row would change.

## Done when

Tests 1–5 pass, the owner has applied the migration to prod (or asked you to), and the summary and UPDATE are sent. No commit.


## Corrections from the test-plan review (2026-12-08). These OVERRIDE the steps above where they conflict.
1. **Upsert target:** a partial unique index can't be an `ON CONFLICT` target from supabase-js (Postgres 42P10). Use a plain constraint: `alter table transactions add constraint transactions_season_external_key unique (season_id, external_id);`. NULLs don't collide, so legacy rows are fine.
2. **Duplicate probe first:** before the `matchups_natural_uidx` migration, run the duplicate probe across **all** seasons (`probe-queries.sql`, `bad_dup_matchups`). It must be 0, which it was on 2026-12-08.
3. **No prod data on Supabase branches.** Acceptance test 5 can't run there. Either run the idempotency check against a **local Supabase** (`supabase start`) seeded from a `pg_dump --data-only` of prod, or add `--out <file>` to write the planned rows as JSON and diff two runs. Prefer `--out`: no prod writes, no dump.
4. **Dry-run against prod** is allowed only with the P1 write guard in place (P1 step 7), which throws on any write.
5. **Fixtures:** test 2 needs a real `mBoxscore` payload slice. Take it from the P1 upload-artifact; until then, a hand-made minimal JSON shaped like ESPN's.
6. **I-L1:** in `getTeams`, change `[t.location, t.nickname].filter(Boolean).join(" ").trim() ?? ...` so that it ends in `|| ("Team " + t.id)`. Unit-test an ESPN team with an empty location and nickname.
7. **I-L2:** before inserting matchups, check that `teamIdByExternal` has both ids. If it doesn't, throw `Unmatched ESPN team id <id> in week <w>` instead of letting the insert fail with a not-null error. Unit-test it.


## Corrections from the Devin Opus review (2026-12-08). These OVERRIDE earlier steps where they conflict.
1. **Shrink guard (M-06):** a pure `assertNotShrinking(existingCount, newCount, { maxDropPct: 20 })`. It throws on 0 new rows or a drop of more than 20%. Use it before every replace-week write (lineups, matchups, stat lines) and before transactions. Unit-test it. On a throw, STOP and report; never override it.
2. **Backfill is an explicit flag:** `--backfill-transactions`, run once by the owner. Don't infer "first run".
3. **Transaction classification (M-04) comes before any backfill.** Inspect one archived `mTransactions2` payload. Classify from `transaction.type` (`WAIVER`, `FREEAGENT`, `TRADE_ACCEPT`, …) plus item types. Write the mapping as a tested pure function. Dedupe trade lifecycle records (proposal/accept/uphold) to one trade. STOP if one trade still appears more than once. Check whether period-0 (preseason) transactions need fetching.
4. **`matchups_natural_uidx`** is an expression index. It's a guard only, never an `onConflict` target.
5. **RPC security (M-11):** `security invoker`. Then `revoke execute on function … from public, anon, authenticated; grant execute … to service_role;`. Acceptance test: calling it with the anon key is denied. The RPC checks the lock through `seasons.year` for `stat_lines`.
6. **Test 2:** also filter `schedule` by `matchupPeriodId === W`.
7. **Test 4:** require transactions in most weeks that had activity, plus a "count never decreases" check. "More than 9" is too weak.
8. **Script tests:** put `// @vitest-environment node` at the top (the config sets jsdom globally). Use `randomUUID` from `node:crypto`.
9. **Draft picks (M-07):** upsert on `(season_id, overall_pick)`; no season-wide delete.


## Owner decision (2026-12-08): Q2 = backfill if ESPN serves the data: 2026 weeks 1–13, then 2023–2025. Probe each season with one `mTransactions2&scoringPeriodId=1` call first, and report what comes back before writing anything.

