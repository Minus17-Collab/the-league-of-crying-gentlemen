---
plan: P4c
executor: Devin, model swe-2-high (free)
depends_on_plan: P4a (PR 28; migration already applied)
status: ready
---

# P4c: Create the next season when a season locks; 2026 ADP file

## Owner decisions (2026-12-10, in the project thread)
- When 2026 locks, add the 2027 season right after, copying 2026's settings.
  Without an unlocked season, `pickSyncSeason` throws, and the sync fails with
  a Discord alert three times a week.
- Fetch the 2026 preseason ADP so 2026 picks get a Draft Night grade.
- Keep the lock timing as designed. The approval request arrives Jan 4–8.

## Where
- Read the code from `C:\Users\MinusPC\CascadeProjects\ffw-p4`, which has P4a committed.
- Devin cannot write there. Stage **complete files** under
  `.agents/p4c-staging/` in the main checkout, mirroring repo paths, plus a
  README that lists them.
- No commits, no DB writes, no migrations. Read-only SQL or GETs are fine.

## Deliverables
1. **`scripts/lib/next-season.ts`**: a pure `planNextSeason(source)` that takes
   the locked season's row, `roster_slots` and `scoring_rules`. It returns the
   rows to insert for `year + 1`:
   - **Season row.** Copy `league_id, espn_league_id, regular_weeks,
     playoff_teams, playoff_matchup_period_length, draft_type, keeper_count,
     divisions`. Use `is_locked = false`, `lock_pending_at = null`,
     `exclude_from_alltime = false`.
   - **Roster slots and scoring rules.** Copy every column except `id` and
     `season_id`.

   Unit tests cover:
   - every copied column;
   - the flags reset;
   - no ids are reused;
   - the hardcoded column lists match `database.types.ts` (a test that fails if
     `seasons` gains a column that isn't classified as copy or reset).
2. **`scripts/lock-season.ts --confirm`.** After `is_locked`, grades and records
   succeed, create the next season:
   - **Already exists:** if a `seasons` row for `year + 1` exists, log it and do
     nothing.
   - **Otherwise:** insert the season, then its slots and rules.
   - **Failed insert:** if any insert fails, delete the new season row (it is
     unlocked, so the trigger allows it) and exit 1. Never leave half a season.
   - **Tests:** use the fake-client pattern from `scripts/lock-season.test.ts`.
     Cover create, already exists (zero POSTs), and rollback when the rules
     insert fails.
   - **Separate command:** add `--create-next-only --year Y` (Y must be locked),
     so the owner can re-run this step if it failed after the lock.
3. **`scripts/sync-espn.mjs`.** ESPN won't have the 2027 league until the
   commissioner renews it, usually months later. When the unlocked season's
   ESPN fetch returns 404, or a league with no `status.isActive` or no
   schedule:
   - log `ESPN has no <year> league yet — nothing to sync`;
   - write no `sync_runs` row, or one with status `success` and that message.
     Pick whichever matches the existing code; say which.
   - set `SYNC_STATUS=idle` in `$GITHUB_ENV`;
   - exit 0.

   In `sync.yml`, skip the rebuild and the success Discord message when
   `SYNC_STATUS == 'idle'`. Do not swallow any other error.

   **First check this on ESPN read-only:** GET
   `.../seasons/2027/segments/0/leagues/<id>?view=mSettings` with the cookies,
   and paste the status code and the top-level keys into the README.
4. **ADP 2026.** In `scripts/fetch-historical-adp.mjs`:
   - add 2026 to `YEARS`;
   - add a header note that FFC's 2026 window is 2026-09-08..09-15 with 733
     drafts, while the league drafted 2026-08-29. The 2026 ADP is ~10 days after
     the draft and partly after week-1 kickoff, so Draft Night grades for 2026
     are less comparable than 2023–2025, whose windows ended ~Sep 1.

   Claude already saved `data/history/adp-2026.json` in ffw-p4; don't regenerate
   it.
5. **`compute-draft-grades.mjs`.** When the season's ADP `meta.end_date` is after
   the league's draft date, record that in the existing `data_gaps` row text.
   Read the draft date from ESPN `mSettings.settings.draftSettings.date` at fetch
   time and store it in the ADP file as `leagueDraftDate`.

   Add `leagueDraftDate` to 2026 only, and only in the fetch script's output
   shape. Claude will add it to the saved file. For years without it, nothing
   changes.
6. **RUNBOOK.** After `--confirm`, the next season exists with copied settings.
   If the league's rules or roster change for 2027, re-seed before the draft
   (see `scripts/seed-2026.mjs`). Document `--create-next-only` and the quiet
   "no ESPN league yet" sync behaviour.

## STOP and ask (Claude's inbox) if
- copying any `seasons` column seems wrong;
- the ESPN 2027 response doesn't fit the 404 / inactive cases above;
- a change would need a migration.
