---
trigger: glob
globs: scripts/**, supabase/**, .github/workflows/sync.yml
description: Data-write safety for the ESPN sync and DB scripts (season from data, no season-wide deletes, per-period fetches).
---

# Data-write safety (from full-audit-2026-12)

- **R-01: Seasons come from data, never the clock.** Resolve the season from ESPN `seasonId` plus the DB's unlocked `seasons` row. `new Date().getFullYear()` is banned in sync and compute scripts, because week 17 is played in January.
- **R-02: No season-wide deletes.** Replace at most one (season, week) at a time, inside one transaction (a Postgres function through `.rpc()`), or upsert on a natural key. The delete scope must equal the fetch scope.
- ESPN views return only the current period without `scoringPeriodId`. Loop the weeks.
- Link `players` and `player_external_ids` with client-generated UUIDs. Never rely on insert-return ordering.
- Locked seasons are read-only. Keep both the script guard and the DB trigger.
- Derive league format (championship week, team count) from the `seasons` row. Never hardcode it.
- Paginate reads that can exceed 1000 rows, in scripts **and** in `src/lib/data` (manager pages were already truncated).
- Refuse to shrink: abort a replace-week write on 0 rows or a drop of more than 20%.
- New RPCs: `security invoker`, plus revoke execute from public/anon/authenticated.
- Before and after any change here, run `.claude/skills/ffl-sync-safety/reference/probe-queries.sql` and compare.

Why: in Dec 2026 these exact mistakes wiped 2026 transaction history, left all 2026 lineup points NULL, and would have crashed the sync before the championship.
