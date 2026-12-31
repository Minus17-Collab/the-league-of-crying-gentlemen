---
name: ffl-sync-safety
description: Safe-change checklist for the ESPN → Supabase sync and the scripts that write league data (scripts/sync-espn.*, compute-*, backfill-*, lock-season). Use before editing any script that writes to Supabase, when adding an ESPN view or stat, when a sync run fails, or when data on the site looks wrong (missing weeks, phantom ties, wrong champion, empty points).
---

# FFL sync safety

The sync is where this project loses data. It's the one place a quiet bug becomes a wrong score or deleted history. Scoring correctness outranks everything else (AGENTS.md priority 1).

## Before you edit

1. Read `reference/espn-quirks.md`. Every item in it has already broken this project once.
2. Find the season and week you're changing from **data**, never from the clock. `new Date().getFullYear()` is wrong from Jan 1, because week 17 is played in January.
3. Check that no locked season (`seasons.is_locked`) can be written to. If the DB trigger from plan P4 exists, rely on it **and** keep the script guard.

## Rules for any write path

- **No season-wide deletes.** Replace one (season, week) at a time, inside one transaction (a Postgres function called through `.rpc()`), or upsert on a natural key.
- **Fetch per period.** ESPN views (`mBoxscore`, `mRoster`, `mTransactions2`) return only the *current* period unless you pass `scoringPeriodId=W`.
- **Link identities explicitly.** Generate UUIDs client-side and insert both `players` and `player_external_ids` from the same tuples. Never rely on insert-return ordering.
- **Keep provider data inside `lib/providers`.** ESPN ids go only in `player_external_ids`. Never put numeric `proTeamId` in `players.nfl_team`.
- **Paginate** every read that can exceed 1000 rows (PostgREST cap).
- **Treat in-progress weeks as unplayed.** ESPN reports 0-0 with `is_final = false`. Any win/loss/tie, record or recap logic must check `is_final`.
- **Derive the championship week from the season row:** `regular_weeks + ceil(log2(playoff_teams)) * playoff_matchup_period_length`. That is week 17 for 2023, 2024, 2025 and 2026.
- **Log honestly.** Write one `sync_runs` row at the end (`success | partial | failed`, with per-step counts), check the insert error. Exit non-zero only when the matchups step fails; a partial run exits 0 so records and the rebuild still run, and sends its own Discord notice.
- **Refuse to shrink.** Before replacing a week, abort if ESPN returned 0 rows or more than 20% fewer than exist. An expired cookie can return 200 with empty rosters.
- **Lock down RPCs.** New write functions stay `security invoker`, and get `revoke execute … from public, anon, authenticated`. The anon key is public in the site bundle.
- **The repo is public.** Never upload raw ESPN payloads with `members` or `owners` as artifacts.
- **Use one implementation per algorithm.** Import `computePoints`, the records engine and the grading module. Never paste a copy into a script.

## Verify

1. A `--dry-run` against prod (reads only) prints counts. Compare them with `reference/probe-queries.sql` run before the change.
2. Run the full sync twice against a local Supabase seeded from a data dump, or use `--out` JSON diffs. Supabase branches have no prod data. The row counts or JSON must be identical (idempotency).
3. `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
4. Run the integrity probes (`reference/probe-queries.sql`, "after" section). Any non-zero "bad" count means stop and report.

## Stop and ask the owner when

- ESPN's season id and the DB's unlocked season disagree.
- A recomputed score differs from ESPN by more than 0.005.
- A change would touch `src/lib/scoring/engine.ts`, a locked season, or need a destructive migration.

Worked example and history: `reference/incidents.md`.
