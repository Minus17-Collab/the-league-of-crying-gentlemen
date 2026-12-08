# Code integrity audit: The League of Crying Gentlemen

Dec 8, 2026 · Exported from the Claude Doc at https://claude.ai/artifact/6v3G3euxG93t6npWX96b4v

## Summary

The codebase is in decent shape on the surface: typecheck, lint (zero warnings) and all 79 unit tests pass, RLS is on for every table, and no secrets are in the repo or its history. The real risks are in the data pipeline that runs in GitHub Actions, not in the pages.

The three things worth acting on first:

1. **The sync job will break in January and miss championship week.** It picks the season from the calendar year, so on Jan 1, 2027 it starts looking for a "2027" season that doesn't exist. This needs a fix before the end of December.
2. **Manager career pages are probably undercounting already.** One query reads every lineup entry for a manager, and Supabase stops at 1,000 rows. A manager with four seasons has about 1,150.
3. **The tested code isn't the code that runs.** The scoring, records, grading and ESPN code under `src/lib` has the unit tests, but nothing imports it. The scripts that actually write data are hand-copied JavaScript versions with no tests.

This audit was done by reading the code and running checks. **The production build and the e2e test could not be run here**, because this environment's network blocks Supabase. GitHub Actions builds the site with the real keys, so a green CI run there is the build check. (Update: both were later run on the user's PC and passed.)

## How the audit was done

- Ran `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm audit` on `main` at commit `c5b951e`.
- Read the sync and records scripts, the data layer (`src/lib/data`), the Supabase migrations and RLS policies, the three workflows, and the page routes.
- Checked the code against the house rules in `AGENTS.md` (no `any`, no non-null assertions, scoring is data, locked seasons are immutable, and so on).
- Cross-checked the ESPN stat mappings against the 2026 league's scoring settings, and scanned the repo history for leaked keys.

## Check results

| Check | Result |
| --- | --- |
| Install (frozen lockfile) | Pass |
| Typecheck | Pass |
| Lint (zero warnings allowed) | Pass |
| Unit tests | Pass, 79 of 79 |
| Production build | Not run (Supabase blocked here) |
| E2E test | Not run (Supabase blocked here) |
| Dependency audit | 22 advisories in production dependencies (see finding 7) |

## High priority

### 1. Sync will look for the wrong season from January 1

`scripts/sync-espn.mjs` sets `year = new Date().getFullYear()`. The league plays 14 regular weeks and three playoff rounds, so the championship is NFL week 17, which ends Monday, Jan 4, 2027. The Friday Jan 1, Monday Jan 4 and Tuesday Jan 5 syncs will all ask for season 2027, fail with "Season 2027 not found", and the final championship scores will never be ingested automatically. Records and the live site stay frozen at week 16.

**Suggestion:** take the season year from ESPN rather than the clock (the league settings response carries its season id), or fall back to the most recent unlocked season in the database. A simple stopgap is "if the month is January or February, use last year." Add a unit test for a January date.

### 2. Manager pages silently drop data past 1,000 rows

`getManagerDetail` in `src/lib/data/league.ts` (around line 535) loads every `lineup_entries` row for a manager in one request. Supabase caps a request at 1,000 rows (`max_rows = 1000` in `supabase/config.toml`, and the same default on hosted projects). From the archived rosters, a team has about 300 lineup rows per season, so a manager who has played 2023 through 2026 has about 1,150. The rest are cut off with no error, which skews top scorers, favorite player, strongest position and "players rostered" on those pages.

The scripts already handle this with a paging helper (`fetchAll` in `validate-scoring.mjs`, `fetchAllRows` in `compute-draft-grades.mjs`). The web data layer doesn't. The all-players query used for the draft board (around line 950) is under the cap today but will cross it as history grows.

**Suggestion:** add one shared paging helper to `src/lib/data` and use it for every query on a table that grows each week (`lineup_entries`, `players`, `draft_picks`, `matchups`). Better still, move these per-manager totals into a SQL view so the page reads a handful of rows.

### 3. The tested code is not the code that writes your data

Nothing in the app or scripts imports these modules: `computePoints` (`src/lib/scoring/engine.ts`), `getStatProvider` and the whole ESPN provider (`src/lib/providers`), the records engine, the draft grading engine, or the `server`, `client` and `service-role` Supabase clients. The unit tests cover them well, but they never run in production.

What actually writes data are `sync-espn.mjs`, `compute-records.mjs` and `compute-draft-grades.mjs`. Their headers say they "mirror" the TypeScript logic by hand and must be kept in sync, and they have no tests. So a bug in the live pipeline wouldn't be caught by CI, and a fix to the TypeScript wouldn't change what the site shows. Finding 1 is an example: the same calendar-year logic exists in both places.

Related: the site's scores are ESPN's own totals, not the output of `computePoints`. That's fine while mirroring ESPN in 2026 (and `validate-scoring.mjs` checks the two agree), but the scoring engine has to be wired into the pipeline before the 2027 cutover.

**Suggestion:** convert the three production scripts to TypeScript that imports from `src/lib` directly, then delete the hand-copied logic. Recent Node 22 releases can run TypeScript files directly, or `tsx` can be added as a dev dependency. Start with `compute-records`, since its TypeScript twin already has 17 tests.

## Medium priority

### 4. Delete-then-insert writes aren't atomic

The sync deletes the last three weeks of matchups and then re-inserts them, deletes all of a season's transactions and re-inserts them, and `compute-records` does the same per record. These are separate requests. If the insert fails, the rows stay deleted until the next successful run. The automatic rebuild only fires on success, but any push to `main` in that window deploys a site with missing weeks.

**Suggestion:** switch to upserts on a unique key, or move each delete and insert into one Postgres function so it happens in a single transaction.

### 5. Overlapping syncs can double-count wins and losses

`sync.yml` has no `concurrency` group, and the `matchups` table has no unique constraint on season, week and team. A manual run that overlaps a scheduled one can insert the same matchups twice, and `updateTeamRecords` would then count those games twice.

**Suggestion:** add `concurrency: { group: espn-sync, cancel-in-progress: false }` to the workflow, and a unique constraint on `(season_id, week, home_team_id)` in a new migration.

### 6. Locked seasons are protected only by script code

`AGENTS.md` says a locked season must never change. Today that's a check at the top of each script. The service-role key bypasses RLS, so a future script, a one-off backfill or a manual dashboard edit can still change a locked season.

**Suggestion:** add a database trigger on `matchups`, `lineup_entries`, `teams`, `transactions` and `draft_picks` that rejects writes when the row's season is locked. That turns the rule into a guarantee.

### 7. Out-of-date Next.js and sharp

`pnpm audit` reports 22 advisories against production dependencies, 5 of them critical, almost all in `next@16.3.0`. Most of them (image optimizer, server actions, `use cache`, self-hosted caching) only matter on a running Next.js server, and this site is a static export on GitHub Pages, so the live site isn't exposed to them. They do run during the build, though, and staying this far behind makes future upgrades harder.

**Suggestion:** upgrade `next` and `eslint-config-next` to 16.4.5 or later and `sharp` to 0.35.5 or later, then confirm the build passes in CI. The `zod` advisory is only fixed in the v4 line, and zod only validates ESPN responses here, so it can wait for a planned v4 migration.

### 8. A missing key still produces a green build

`AGENTS.md` already notes that a missing Actions variable expands to an empty string, giving a passing build that serves a broken site. Nothing guards against it yet. Separately, the four Supabase client files read keys with `process.env.X!`, which is the non-null assertion the house rules ban.

**Suggestion:** add a small `requireEnv(name)` helper that throws a clear error when a value is empty, and use it in those four files. That fixes the rule violation and makes a misconfigured build fail loudly. Also add the `@typescript-eslint/no-non-null-assertion` lint rule so the ban is enforced, since lint passes today with about a dozen of them in the code.

### 9. Weekly recaps won't build for 2027

`src/app/recap/[year]/[week]/page.tsx` hardcodes `[2024, 2025, 2026]`. Next season's recap pages won't exist until someone edits that list.

**Suggestion:** use the existing season-years query, as the other year-based pages do.

## Low priority and cleanup

- **Sync run log is unreliable.** `logRun` ignores its own insert error, and it stamps `started_at` and `finished_at` at the same moment, so run durations are always zero. Record the start time when the run begins and throw or warn if the log write fails.
- **Team-name fallback never fires.** In `getTeams`, `[location, nickname].join(" ").trim() ?? ...` never reaches the `Team N` fallback, because an empty string isn't null. Use `||`.
- **Unmatched team ids give a vague error.** If a matchup's ESPN team isn't found, the insert fails with a not-null error. Check for it and name the team.
- **Stale comments and dead code in the sync script.** The header says it doesn't write stat lines or transactions, but it does. `year < new Date().getFullYear()` is always false.
- **Long id lists in URLs.** The manager page passes hundreds of ids in one `.in()` filter. As history grows, that can exceed URL length limits. The SQL view from finding 2 avoids it.
- **Thin end-to-end coverage.** The only e2e test is six lines and isn't run in CI, and `src/sanity.test.ts` is a leftover placeholder. Adding one smoke test per page type to the CI build would catch broken pages before deploy.

## What checked out

- RLS is enabled on all 21 tables, with public read only on history tables and authenticated-only read on stat lines, transactions, external ids and sync logs. The `public_sync_status` view intentionally runs as its owner and only exposes one timestamp.
- No secrets in the repo or its git history (scanned for Supabase JWTs and ESPN cookie patterns). All `.env` files are ignored except the example.
- All 46 scoring items in the 2026 ESPN league settings map to a stat key, and the sync script's mapping matches the TypeScript one exactly.
- No `any`, `@ts-ignore` or provider imports outside `src/lib/providers`.
- The scheduled sync's DST handling, gateway retry logic and in-progress-week guards (`is_final`) look correct.

## Suggested order

1. Fix the January season-year bug (finding 1) before the end of December.
2. Page the manager queries (finding 2).
3. Add the sync concurrency group and matchups unique constraint (finding 5), then make the writes atomic (finding 4).
4. Upgrade Next.js and sharp (finding 7) and add the env guard (finding 8).
5. Plan the move of the scripts onto the tested TypeScript code (finding 3) before the 2027 cutover, and add the locked-season trigger (finding 6) as part of it.
