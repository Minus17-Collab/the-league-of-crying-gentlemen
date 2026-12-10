---
plan: P4
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free)
findings: F-08, F-14, F-15, F-16
depends_on_plan: P1, P3 (lock must not run before 2026 points exist)
status: draft, needs Q4 (manual vs automatic lock) and Q5
---

# P4: Enforce season locks in the database, add constraints, move hardcoded season rules into data

## Migrations (additive only; apply to a Supabase branch first; `pnpm db:types` after)

1. `…_season_lock_trigger.sql`: `create function enforce_season_unlocked() returns trigger`. It looks up the season (directly through `season_id`, or through `teams.season_id` for `lineup_entries`) and raises `'season % is locked'` when `is_locked`. Attach it `before insert or update or delete` on `matchups, lineup_entries, draft_picks, transactions, teams, scoring_rules, roster_slots, awards`. `stat_lines` is keyed by `year`, so join `seasons` on year.
   - Exception path: a `set_config('app.allow_locked_write','on',true)` GUC, checked by the trigger, for a commissioner-approved correction. Document it in the RUNBOOK.
2. `…_constraints.sql`: CHECKs on `transactions.type in ('add','drop','trade','waiver')`, `sync_runs.status in ('success','partial','failed')`, `record_definitions.scope` and `direction`, and `week > 0`. **First run the read-only queries that prove no row violates them, and paste the results in your summary.**
3. `…_season_flags.sql`: `alter table seasons add column exclude_from_alltime boolean not null default false; update seasons set exclude_from_alltime = true where year = 2023;`. This `update` is data the owner already decided; quote the decision in your summary.
4. Optional (F-16, Q5): a `site_status` table with one row (`last_successful_sync_at`, `through_week`). Public read under RLS. The sync writes it. Drop the definer view **only after** the footer reads the new table.
5. Make `transactions.occurred_at` nullable (from F-13). The sync then stores null plus a `data_gaps` row when ESPN omits the date.

## Code

- Replace `PERMANENTLY_EXCLUDED_SEASON_YEARS` in `src/lib/data/records.ts` and `scripts/compute-records.mjs`, and `year === 2023` in `src/lib/data/league.ts:871`, with the `exclude_from_alltime` flag.
- `src/app/recap/[year]/[week]/page.tsx`: derive the years from `seasons`.
- `src/lib/data/league.ts:1205`: remove the invented fallback format; render "format unknown" if the columns are null.
- `scripts/lock-season.ts`, which:
  - refuses unless every matchup is `is_final` and exactly one winners-bracket `is_championship` game is final and has a winner
  - prints a preview, and requires `--confirm`
  - sets `is_locked`, then runs `compute-draft-grades` and `compute-records`
  - Q4 decides whether `sync.yml` calls it automatically after the final.

## Acceptance

1. On the branch, `update matchups set home_score = home_score where season_id = <2025>` fails with "season … is locked".
2. The same update on 2026 succeeds.
3. `pnpm build` output is unchanged for `/records` and `/h2h` (diff the `out/records/index.html` text before and after: same numbers).
4. Unit test: `lock-season` refuses when any matchup isn't final.

## STOP and ask if

Any existing row violates a new CHECK, or a page's numbers change in acceptance test 3.


## Corrections from the test-plan review (2026-12-08). These OVERRIDE the steps above where they conflict.
1. **Trigger correctness:**
   - `RETURN OLD` on DELETE and `RETURN NEW` otherwise. Returning NULL from a BEFORE trigger silently cancels the write.
   - On UPDATE, check **both** the old and new season. Read the bypass with `current_setting('app.allow_locked_write', true)` (missing_ok).
   - `lineup_entries` resolves its season through `teams`. `stat_lines` resolves through `seasons.year`.
2. **Don't lock `awards`.** Awards are added after a season ends.
3. **CHECK migrations:** run a pre-check query per constraint. If prod has a violation, use `add constraint … not valid`, report it, and validate only after the owner decides.
4. **Page diff path:** the static export writes `out/records.html` and `out/h2h.html`, not `…/index.html`.
5. **`lock-season`:** expose a pure `canLock({ matchups, lineupRows, champWeek })` returning `{ ok, reasons[] }` and unit-test it. "Has a winner" means `is_final` and `home_score <> away_score` (there's no winner column). The gates are:
   - every matchup is final
   - exactly one championship game, in the computed week
   - **no lineup row with null points**
   - **starter sum equals the matchup score within 0.01** for every team-week (P3 SQL)

   Without `--confirm`, it writes nothing (test this).
6. **Branch caveat:** Supabase branches have no prod data, so do the before/after comparisons on a local Supabase with a data dump (see P2 correction 3).


## Corrections from the Devin Opus review (2026-12-08). These OVERRIDE earlier steps where they conflict.
1. **Make acceptance 1 real:** a row trigger doesn't fire on 0 rows. On the test database, seed a locked season with a matchup, assert `count > 0`, then assert the update fails.
2. **Exclude from the trigger:** `record_results`, `draft_pick_grades`, `data_gaps`, `sync_runs` and `awards`. Consider blocking edits to a locked `seasons` row other than the `is_locked` flip.
3. **`lock-season` runs grading only after owner decision Q8 (M-03).** The decision is whether to freeze earlier seasons' grades. STOP until it's answered.
4. **RUNBOOK:** unlocking and re-syncing a season wipes its transactions and cascades to draft grades (M-07, F-02) until P2 lands. Write that down.

## Owner decisions (2026-12-08). Final.
- **Q4: automatic detection, owner-approved lock.**
  - Add `seasons.lock_pending_at timestamptz` (additive).
  - A step in `sync.yml` (after the sync) runs `lock-season --check`.
  - When the last scheduled matchup period is final **and** the Wednesday after it has passed (US Eastern; this lets stat corrections land), and `canLock` passes, it sets `lock_pending_at` and sends a Discord message asking for approval.
  - While `lock_pending_at` is set, the sync treats the season as read-only.
  - The real lock (`is_locked = true`, then grades, then records) runs only through `lock-season --confirm`, which the owner approves (a manual `workflow_dispatch` with a `confirm` input, or a Claude run after the owner's yes in the thread).
  - Never set `is_locked` without that approval.
- **Q8: freeze grades.** `compute-draft-grades` writes grades only for the season being locked. It must never update rows of already-locked seasons. Earlier seasons may feed the curve as inputs. Acceptance: `draft_pick_grades` rows for 2023–2025 are byte-identical before and after locking 2026.
- **Q5:** commit `20260101000013_document_sync_status_view_security.sql` as-is (it's already applied).


## Execution context (Claude, 2026-12-10). This OVERRIDES the steps above where they conflict.
**Scope of this round: P4a, the season lock only.** It has to be ready before the 2026 final (about Jan 3), with the lock about Jan 6. Constraints (migration 2), `site_status` (4) and nullable `occurred_at` (5) move to P4b later. Do not do them now.

**Where:**
- Code base is `C:\Users\MinusPC\CascadeProjects\ffw-p4` (branch `claude/p4-season-lock`, on top of P3 commit 8247215). Read from there.
- Devin cannot write there. Stage **complete files** (not patches) under `.agents/p4-staging/` in the main checkout, mirroring repo paths, plus a README listing them.

**No DB writes, no commits, no applying migrations.** Claude applies migrations only after owner approval. Read-only SQL through scripts is fine.

**Deliverables:**
1. Migration `supabase/migrations/20261210000001_season_lock.sql`, additive:
   - `seasons.exclude_from_alltime boolean not null default false`, plus `update seasons set exclude_from_alltime = true where year = 2023`. Owner decision: season 1 (2023) is permanently excluded from all-time records, already encoded as `PERMANENTLY_EXCLUDED_SEASON_YEARS = [2023]`.
   - `seasons.lock_pending_at timestamptz null`.
   - `enforce_season_unlocked()` trigger function, per correction 1 above:
     - RETURN OLD on DELETE, NEW otherwise;
     - on UPDATE, check old and new;
     - bypass with `current_setting('app.allow_locked_write', true) = 'on'`.
   - Attach `before insert or update or delete ... for each row` on `matchups, lineup_entries (via teams), draft_picks, transactions, teams, scoring_rules, roster_slots, stat_lines (via seasons.year)`.
   - NOT on awards, record_results, draft_pick_grades, data_gaps or sync_runs.
   - On `seasons` itself: a separate trigger. When `old.is_locked` is true, block any update unless the bypass is on, or the update only changes `is_locked` (an unlock).
   - Check first that every table and column named exists: read `supabase/migrations/`.
2. `src/lib/supabase/database.types.ts`: add the two `seasons` columns by hand, in the generated style. Claude regenerates it after applying.
3. Replace `PERMANENTLY_EXCLUDED_SEASON_YEARS` with the flag:
   - in `src/lib/data/records.ts`, `scripts/compute-records.mjs` and the `year === 2023` at `src/lib/data/league.ts:~891`;
   - select `exclude_from_alltime`, and update the comment in `src/lib/records/types.ts`.
   - Output must be identical (acceptance 3: diff `out/records.html` / `out/h2h.html` before and after).
4. `scripts/lib/can-lock.ts`: pure `canLock({ matchups, lineupRows, champWeek, now })` returning `{ ok, reasons[] }`, with the gates from correction 5:
   - all final;
   - exactly one championship game, in `champWeek`, final with `home_score <> away_score`;
   - no null points;
   - starter sum = matchup score within 0.01 (reuse `starterSumMismatch` from `scripts/lib/lineup-points.ts`).
   
   Also `isLockDue({ lastPeriodFinalAt or champWeek dates, now })` for the "Wednesday after the final, US Eastern" rule. Unit tests for both.
5. `scripts/lock-season.ts` (Node runs `.ts` directly; copy the CLI style of `scripts/fill-lineup-points.ts`):
   - `--year Y --check`: read-only unless due and canLock passes; then sets `lock_pending_at` (only that column), prints a summary and writes `LOCK_PENDING=Y` to `$GITHUB_ENV` if set.
   - `--year Y --confirm`: requires canLock ok, sets `is_locked = true` (only that column), then runs `compute-draft-grades.mjs --year Y` and `compute-records.mjs` as child processes.
   - No flag: preview only, writes nothing (test this with a fake client, as in the P3 write-path tests).
   - Refuses an already-locked season.
6. Q8, freeze grades: `compute-draft-grades.mjs` gets `--year Y` for writes. It upserts grades only for that season, uses earlier seasons as curve inputs only, and never writes rows of other locked seasons. Show how the default (no `--year`) run behaves now and make it safe (refuse, or same rule).
7. `sync-espn.mjs`: treat a season with `lock_pending_at` set as read-only. Skip all write steps with a clear log line and exit 0.
8. `.github/workflows/sync.yml`:
   - after the sync step, add `node scripts/lock-season.ts --year <season> --check`;
   - if `LOCK_PENDING` is set, send a Discord message through the existing `DISCORD_UPDATES` pattern, asking the owner to approve the lock.
   - Add a `workflow_dispatch` input `confirm_lock_year`. When it's given, the workflow runs `--confirm` for that year instead of syncing.
9. RUNBOOK: how locking works, the bypass GUC for an approved correction, and the warning from Devin Opus review correction 4.

**STOP and ask (in Claude's inbox) if:**
- a table or column in the plan doesn't exist;
- the records page output would change;
- the Discord or workflow change needs a new secret.
