# RUNBOOK

Operational guide for running and maintaining the league platform. See
`AGENTS.md` for architecture invariants and `ROADMAP.md` for the build
plan and current phase status.

## First-time setup

1. **Supabase project**
   - Create an account at supabase.com and a new project.
   - Copy the project URL, anon key, and service-role key into `.env.local`
     (copy from `.env.example` first — never commit `.env.local`).
   - Install the Supabase CLI and run `supabase login`, then
     `supabase link --project-ref <your-project-ref>` from the repo root.
   - Apply migrations: `pnpm db:migrate` (runs `supabase db push`).
   - Regenerate types: `pnpm db:types`.

2. **GitHub repo**
   - Create a new private repo on GitHub.
   - From the repo root: `git remote add origin <repo-url>`, then
     `git push -u origin main`.

3. **GitHub Pages + Actions**
   - Repo Settings → Pages: source = GitHub Actions, custom domain =
     `thecryinggents.org` (DNS + HTTPS cert are already provisioned).
   - Add the `.env.example` values under Settings → Secrets and
     variables → Actions. The split matters — the workflows read each
     name from one specific context, and a name in the wrong context
     expands to an empty string instead of failing the run, so the build
     goes green and ships a broken site:
     - **Variables** tab: `NEXT_PUBLIC_SUPABASE_URL`, `ESPN_LEAGUE_ID`
     - **Secrets** tab: `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
       `SUPABASE_SERVICE_ROLE_KEY`, `ESPN_SWID`, `ESPN_S2`
   - `.github/workflows/deploy.yml` builds the static export and
     publishes it to Pages on every push to `main` (or manual dispatch).
     **The site only updates when this runs** — it's a static export
     (`output: "export"` in `next.config.ts`), so new rows in Supabase are
     invisible on thecryinggents.org until something rebuilds and
     republishes the HTML.
   - `.github/workflows/sync.yml` runs `scripts/sync-espn.mjs` three times a
     week — Fridays 6:00 AM, Mondays 1:00 AM, and Tuesdays 1:00 AM, all US
     Eastern. Actions cron is UTC-only and DST-blind, so each target time
     registers both UTC offsets; the job identifies which one is currently
     active by checking `TZ=America/New_York date +%Z` (EDT vs EST) against
     `github.event.schedule`, not the current hour — GitHub has been
     observed starting these runs 4-7+ hours late, which broke an earlier
     hour-based check on every single run. After a successful sync (and
     `scripts/compute-records.mjs`), it triggers `deploy.yml` itself via
     `gh workflow run deploy.yml` — without this, the sync would keep
     Supabase current but the live site would stay frozen at whatever it
     looked like on the last push to `main`. Needs `permissions:
     actions: write` on the workflow (already set) because this repo's
     default `GITHUB_TOKEN` permission is read-only
     (Settings → Actions → General → Workflow permissions).
   - Optional: set a **Secrets** tab `DISCORD_UPDATES` (a Discord channel's
     Integrations → Webhooks URL) to get a message there whenever a sync
     run succeeds or fails — the credential check, a dependency install, or
     the sync script itself. This is independent of GitHub's own
     per-account notification settings, which can't be configured from a
     workflow. Without this secret set, results are silent except in the
     Actions tab and `sync_runs`.
   - `.github/workflows/ci.yml` runs typecheck/lint/test/build on pull
     requests to `main` — set it as the required status check in branch
     protection.

4. **ESPN credentials** (private league)
   - Log into fantasy.espn.com in a browser, open devtools → Application →
     Cookies, and copy the `SWID` (including its literal braces) and
     `espn_s2` values.
   - Set `ESPN_SWID` and `ESPN_S2` in `.env.local` and as repo secrets
     (Settings → Secrets and variables → Actions).

## Refreshing ESPN cookies

ESPN's `SWID`/`espn_s2` cookies expire roughly annually with no warning.
To check them locally, run the sync job — it performs the credential check
first and, while Phase 2.3's data sync is still unimplemented, does nothing
else:

```bash
node --env-file=.env.local scripts/sync-espn.mjs
```

If that (or one of the scheduled runs) reports a credential failure:

1. Re-extract `SWID` and `espn_s2` from a fresh, logged-in browser session.
2. Update `ESPN_SWID` / `ESPN_S2` in the repo's Actions secrets.
3. Re-run the failed sync manually via the "ESPN sync" workflow's
   "Run workflow" button (or wait for the next scheduled run).

## Re-running the backfill

Not yet implemented as a standalone script (see `ROADMAP.md` Phase 2).
Once built, this section will cover re-running a full historical
backfill safely (idempotent, safe to re-run).

## Adding a new season

The normal path is automatic: `lock-season.ts --confirm` creates the
following year right after locking, copying the locked season's format
settings, roster slots, and scoring rules (see "Locking a season"). The
manual steps below are for standing up a season outside that flow:

1. Confirm the season appears in `fetchAvailableSeasons()` (backed by
   ESPN's `previousSeasons` in `mSettings`).
2. Insert a `seasons` row.
3. Insert that season's `scoring_rules` and `roster_slots` — do not copy
   silently from a prior season if anything changed; confirm with the
   league owner.
4. Run the backfill for that season.

## Editing manager data (`franchises` table)

Manager lifecycle fields are commissioner-edited, not auto-synced:

- **Add a retirement:** set `status = 'retired'` and `retired_season` on
  the franchise row. All historical records, banners, and rivalries stay
  attached — the UI marks them as retired rather than hiding them.
- **Add a new manager:** insert a `franchises` row with their ESPN owner
  GUID in `espn_owner_ids`.
- **Merge a duplicate GUID** (manager rejoined under a new ESPN account):
  append the new GUID to the existing franchise's `espn_owner_ids` array
  rather than creating a second franchise row.
- Any ESPN owner GUID encountered during sync that isn't in any
  franchise's `espn_owner_ids` is a hard ingest error — add it before
  re-running the sync.

## Locking a season

Seasons are immutable once locked (`seasons.is_locked`). The lock flow is
automatic detection plus an owner-approved lock — nothing sets `is_locked`
without the owner's approval.

**How it works:**

1. After every ESPN sync, `sync.yml` runs
   `node scripts/lock-season.ts --year <season> --check` against the
   season the sync just picked. The check is read-only until the season
   is **due** (the Wednesday after ESPN finalizes the last matchup period,
   US Eastern — the delay lets stat corrections land) **and** every
   `canLock` gate passes:
   - every matchup is final;
   - every week 1..championship-week has at least one matchup row;
   - exactly one championship game, in the computed championship week,
     final with unequal scores;
   - no final matchup with a null team or null score;
   - no lineup row with null points;
   - each team-week's starter points sum equals its matchup score.
2. When the season is due and the gates pass, `--check` sets
   `seasons.lock_pending_at` (only that column) and posts a Discord ask
   for approval. `lock_pending_at` is therefore first set on the first
   scheduled sync after the due Wednesday — for 2026 that's expected to
   be **Friday, Jan 8 2027** (ESPN finalizes the last period on Tue
   Jan 5, the Wednesday rule passes Jan 6, and the next scheduled sync
   is Friday morning). While `lock_pending_at` is set the sync treats
   the season as **read-only** — it skips all write steps and exits
   cleanly, so late ESPN stat corrections can no longer drift the
   season before it locks.
3. The owner approves by re-running the "ESPN sync" workflow manually
   (Actions → Run workflow) with the `confirm_lock_year` input set to the
   season year. That run skips the sync and instead runs
   `lock-season.ts --confirm`, which re-runs the data gates, sets
   `is_locked = true`, then runs `compute-draft-grades.mjs --year Y` and
   `compute-records.mjs` itself, and finally **creates the year+1
   season**: a `seasons` row copying the locked season's format settings
   (`league_id`, `espn_league_id`, `regular_weeks`, `playoff_teams`,
   `playoff_matchup_period_length`, `draft_type`, `keeper_count`,
   `divisions` — `is_locked=false`, `lock_pending_at=null`,
   `exclude_from_alltime=false`), plus copies of every `roster_slots`
   and `scoring_rules` row. If a season row for year+1 already exists,
   the step is a no-op; if a child insert fails, the new season row is
   deleted again so a failure never leaves half a season.

To preview the gate results without writing anything:

```bash
node --env-file=.env.local scripts/lock-season.ts --year 2026
```

The same command with `--confirm` also works locally after the owner's
yes in the thread. `--check`, `--confirm` and `--create-next-only` are
mutually exclusive flags, and they disagree on what the season must be:
`--check` and `--confirm` refuse an already-locked season, while
`--create-next-only` requires one — it refuses `--year` unless that
season is already locked, because it copies a finished season's
settings rather than an in-progress one.

If `compute-draft-grades.mjs` or `compute-records.mjs` fails after
`--confirm` has set `is_locked`, the season **stays locked** and a
re-run of `--confirm` refuses (it never re-locks). Recover by running
the two graders by hand, then re-create the next season locally:
`--confirm` exited before reaching the create step, and nothing in
`sync.yml` runs `--create-next-only` — the scheduled path only runs
`--check`, and a re-dispatched `--confirm` is refused on the
already-locked season — so it must be run by hand:

```bash
node --env-file=.env.local scripts/compute-draft-grades.mjs --year <year>
node --env-file=.env.local scripts/compute-records.mjs
node --env-file=.env.local scripts/lock-season.ts --year <year> --create-next-only
```

If instead only the next-season creation failed after the lock (the
season stays locked in that case too), the last command above is the
whole recovery — `--year` must name a locked season.

**After the lock: the next season already exists but ESPN doesn't.**
The sync's `pickSyncSeason` selects the fresh year+1 row as soon as the
old season locks, but ESPN only stands up that league when the
commissioner renews it — usually months later. Until then the sync logs
`ESPN has no <year> league yet — nothing to sync`, writes no `sync_runs`
row, sets `SYNC_STATUS=idle`, and exits 0 — and `sync.yml` skips the
site rebuild and the success Discord message for idle runs. This is
expected and quiet, not a failure. The same "no league yet" payload for
a season that already has `teams` rows is treated as an outage instead —
the run fails loudly. If the league's rules or roster format change for
the new season, re-seed its `scoring_rules` / `roster_slots` before the
draft (see `scripts/seed-2026.mjs` for the ESPN-derived seed shape) —
the auto-created rows are last year's settings verbatim.

Once `is_locked` is true, a `BEFORE INSERT OR UPDATE OR DELETE` trigger
(`enforce_season_unlocked`, migration `20261210000001_season_lock.sql`)
blocks writes to that season's rows in `matchups`, `lineup_entries`
(resolved through `teams`), `draft_picks`, `transactions`, `teams`,
`scoring_rules`, `roster_slots`, and `stat_lines` (resolved through
`seasons.year`). It does **not** cover `awards`, `record_results`,
`draft_pick_grades`, `data_gaps`, or `sync_runs` — post-season output
rows must stay writable. A separate `BEFORE UPDATE OR DELETE` trigger on
`seasons` refuses deletes of a locked row and blocks all updates to it
except the `is_locked` flip itself — which may also clear
`lock_pending_at` in the same step — or passing the bypass below.

### Correcting data inside a locked season (bypass)

For a commissioner-approved correction to a locked season, the bypass
GUC must be set inside **one SQL transaction** — run it in the Supabase
SQL editor or psql, never through PostgREST or supabase-js, which can't
carry a transaction-local setting across calls:

```sql
begin;
set local app.allow_locked_write = 'on';
-- the approved UPDATE/INSERT/DELETE here
commit;
```

`set local` scopes the flag to the transaction, so it clears on
commit/rollback and can't leak into later statements. Run it as the
service role — which bypasses RLS entirely — so this is a server-side
operator path: it bypasses the trigger only, and is not a routine edit
path.

### Unlocking is a last resort — read this first

To unlock, flip the flag back **and clear `lock_pending_at` in the same
statement** — the seasons trigger allows exactly those two changes
together without the bypass:

```sql
update seasons
  set is_locked = false, lock_pending_at = null
  where year = <year>;
```

## Running the end-of-season grading job

Grading runs as part of the owner-approved lock: `lock-season.ts
--confirm` runs `compute-draft-grades.mjs --year Y` (draft grades for the
season being locked only — earlier seasons are curve inputs and their
grade rows stay untouched, owner decision Q8) and then
`compute-records.mjs`. See "Locking a season" above — including the
recovery steps if a post-lock grader fails. To re-run either job on its
own:

```bash
node --env-file=.env.local scripts/compute-draft-grades.mjs --year 2026
node --env-file=.env.local scripts/compute-records.mjs
```

## When the cron reports stale data

`scripts/sync-espn.mjs` (run by the "ESPN sync" workflow) checks ESPN
credentials first and writes a `failed` row to `sync_runs` without touching
gameplay data if the check fails. To recover:

1. Check the latest `sync_runs` row for the failure message.
2. If it's a credential failure, follow "Refreshing ESPN cookies" above.
3. Re-trigger the sync manually (Actions tab → "ESPN sync" →
   Run workflow) or wait for the next scheduled run.

## Database backups

Supabase's free plan keeps no restorable backups, so the owner's PC dumps
the `public` schema nightly into `Documents\crying-gents-backups` (already
synced to OneDrive) as `league_<date>_<time>.dump` plus a row-counts CSV.
A Windows Task Scheduler job runs `scripts/backup/backup-db.ps1` daily;
`scripts/backup/install-backup-task.ps1` sets it up. Run
`scripts/backup/restore-test.ps1` monthly and before risky schema changes.
Setup, retention and real-recovery steps: `scripts/backup/README.md`.

## Commands reference

See `AGENTS.md` "Commands" for the full list (`pnpm dev`, `pnpm build`,
`pnpm test`, `pnpm test:e2e`, `pnpm lint`, `pnpm typecheck`,
`pnpm db:migrate`, `pnpm db:types`).
