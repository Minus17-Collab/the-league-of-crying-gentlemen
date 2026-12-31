---
agent: claude
audit: full-audit-2026-12
created: 2026-12-08
status: draft for owner review (uncommitted)
builds_on: plan-d79a9fe7ce02b2c2.md (Devin, 2026-08-30) and the Devin history digest (section 7)
pending_inputs:
  - Integrity audit attached on the Claude project page (not yet readable from this PC)
  - Devin Opus 5.5 review pass (waiting on connector / go-ahead)
---

# Full Project + Design Audit — The League of Crying Gentlemen

## 0. How to read this

- **Severity:** `CRITICAL` gives wrong or lost data, or breaks the site, soon. `HIGH` is a real defect or invariant violation. `MEDIUM` is a correctness risk or maintainability cost. `LOW` is polish.
- **Every finding is verified.** Each one was checked by reading the code and, where possible, by a read-only query against the live Supabase project on 2026-12-08. The evidence is listed with it. Nothing was changed.
- **Format.** Findings follow the AGENTS.md audit format (Files / Behavior / Depends on / Status). Section 5 gives the fix order, with unlock points.
- **Execution plans.** Each fix phase has a mini-plan written for Devin on **SWE-2 High** in `plans/`. Section 6 explains how those plans are shaped.

### Baseline (2026-12-08)

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | pass |
| `pnpm typecheck`, `pnpm lint`, `pnpm test` (79 unit tests) | pass |
| `pnpm build` (static export, 78 pages from live Supabase) | pass |
| `pnpm test:e2e` | pass. It is **1 test**: the home page has a title. |
| Last successful ESPN sync | 2026-12-04 19:39 UTC, week 13. The Dec 6 run failed and **was not logged** (F-09). |
| Supabase security advisor | 1 ERROR: `public_sync_status` is a security-definer view. This is intentional; see F-16. |

### The short version

The site itself is in good shape: the pages, the records engine and the design system work, and Devin's Aug 30 plan is about 85% shipped. The risk sits in **`scripts/sync-espn.mjs`** and in how production code relates to the tested code:

1. **The sync breaks on January 1** (F-01). The championship (week 17) is played after that.
2. **Transaction history is wiped on every sync** (F-02). The live DB holds 9 transactions for all of 2026, all from week 13.
3. **Every 2026 lineup entry has `points = NULL`** (F-03): all 2,216 rows. 2026 draft grades will come out empty when the season locks.
4. **The 79 passing unit tests cover TypeScript modules that production never runs** (F-05). Production runs hand-mirrored `.mjs` copies.
5. **During the semifinal week, semifinal games can be flagged as the championship** (F-07). That week starts Dec 24.

---

## 1. Data and sync integrity (`scripts/sync-espn.mjs`, `.github/workflows/sync.yml`)

### F-01: The season year comes from the wall clock, so the sync fails from Jan 1, 2027 — CRITICAL, deadline Dec 31
- Files: `scripts/sync-espn.mjs:660` (`const year = new Date().getFullYear()`), and `:684` (`year < new Date().getFullYear()` is always false).
- Behavior: 2026 is set up with 14 regular weeks, 8 playoff teams and 1-week rounds, so playoffs run in weeks 15–17. NFL week 17 falls around Dec 31 to Jan 4. The first sync in January computes `year = 2027`, finds no season row, and exits with "Season 2027 not found". The championship result would never be ingested, and the site would never rebuild with a 2026 champion.
- Fix: resolve the season from data, never from the clock. Use ESPN `mSettings.seasonId` (with `status.currentMatchupPeriod`), cross-checked against the newest unlocked `seasons` row. Fail loudly if the two disagree. Add a unit-tested pure helper `resolveSyncSeason()`.
- Depends on: none.
- Status: open.

### F-02: The transaction sync deletes the whole season's history and re-inserts only the current period — CRITICAL
- Files: `scripts/sync-espn.mjs:537-573`.
- Behavior: `mTransactions2` is fetched without `scoringPeriodId`, so ESPN returns only the current period. The code then deletes **all** `transactions` rows for the season and inserts that one period.
- Evidence: the live DB has 9 rows for 2026, all `week = 13` (3 adds, 6 drops). 2025 has 0 rows.
- Effect: the "franchise transaction activity" record and any trade or waiver feature are silently wrong.
- Fix:
  - Fetch per `scoringPeriodId` for weeks 1..current (or for the target weeks only, once a backfill has run).
  - Add `transactions.external_id text` with `unique (season_id, external_id)` in an additive migration, and upsert on it.
  - Never delete season-wide.
  - Backfill 2026 weeks 1–13.
- Depends on: none (it shares a file with F-04/F-06 but is a separate behavior).
- Status: open.

### F-03: All 2026 `lineup_entries.points` are NULL — HIGH
- Files: `scripts/sync-espn.mjs:265-270` (`pointsFromEntry`), `:276` (`mRoster` with `scoringPeriodId`).
- Evidence: 2026 has 2,216 lineup rows and 0 with points. 2023–2025 have 100% (those were backfilled from a different payload). The starter-sum probe (starter points vs matchup score, 0.01 tolerance) returns **0 mismatches for 2023–2025 and 120 for 2026**: every final team-week.
- Behavior: the `mRoster` view doesn't carry actual stats (`statSourceId 0`) for the requested period, so `appliedTotal` is never found. Downstream effects:
  - `compute-draft-grades.mjs:315` skips null points, so **2026 VOE regrades will be empty** when the season locks.
  - Favorite player, bench points and recap start/sit for 2026 are blank or wrong.
- Fix: two options, and the choice is the owner's (**Q1**):
  - (a) Compute points from `stat_lines` × 2026 `scoring_rules` through `computePoints()`. This is invariant #1, "scoring is data". Store the result, and use ESPN `appliedTotal` as a cross-check that writes a `data_gaps` row on mismatch.
  - (b) Store ESPN's `appliedTotal` taken from `mBoxscore` per week.

  Recommendation: (a), with ESPN as validator. `validate-scoring.mjs` already shows 2024 and 2025 recompute 100% exactly.
- Depends on: F-04 (needs correct per-week stat lines), and F-05 if (a) is chosen and the script should import the real engine.
- Status: open.

### F-04: Stat lines only cover the current week, and stale stat keys are never removed — HIGH
- Files: `scripts/sync-espn.mjs:399-466`.
- Behavior:
  - `mBoxscore` is fetched **without** `scoringPeriodId`, so it returns only the current period's rosters.
  - `player.stats.find(...)` takes the first matching week only.
  - So the "re-sync the two prior weeks to absorb stat corrections" promise (`:746`) holds for matchups but **not for stat lines**.
  - The upsert never deletes a key that ESPN corrected away.
  - Only players on a fantasy roster that week are captured, which is fine for scoring but worth stating.
- Evidence: week 13 currently has 79 stat lines (in progress). Weeks 1–12 have 628–794 each.
- Fix: loop the target weeks with `scoringPeriodId=W`. For each (year, week), replace that week's ESPN stat lines atomically (see F-06).
- Depends on: none.
- Status: open.

### F-05: Production runs hand-mirrored `.mjs` copies; the tested TS modules are dead code in production — HIGH (process and integrity)
- Files:
  - `scripts/compute-records.mjs` (mirrors `src/lib/records/engine.ts`)
  - `scripts/compute-draft-grades.mjs:44` ("mirrors src/lib/grading/draftGrades.ts — keep in sync")
  - `scripts/validate-scoring.mjs:35` (an inline copy of `computePoints`)
  - `scripts/sync-espn.mjs:59-147` (duplicates `src/lib/providers/espn/mappings.ts` **outside `lib/providers/`**, which violates invariant #2)
  - `src/lib/providers/*`, which nothing in production imports
- Behavior:
  - The 79 unit tests prove the TS copies are right, not the code that writes the database.
  - Any fix made in one copy and not the other silently diverges.
  - The `.mjs` scripts are also outside `tsc` (the `tsconfig.json` include has no `*.mjs` and no `checkJs`), so "no `any`, strict mode" doesn't apply to the code that matters most.
  - ESPN payloads in scripts are not Zod-validated, even though `src/lib/providers/espn/schemas.ts` exists.
- Fix (phased; see plan P5):
  - Convert the scripts to `.ts` and run them with `node --experimental-strip-types`. Node 22.13+ has it, and the repo already requires Node 22.13+, so no new dependency is needed. `tsx` is the fallback, but it would be a new dependency.
  - Import `computePoints`, the records engine, the grading module and `getStatProvider()` directly.
  - Split `server-only` out of the provider factory (it throws outside Next) with a small `providers/node.ts` entry, or drop it for scripts.
  - Delete the mirrors.
- Depends on: none to start. F-03(a) and F-11 get simpler after it.
- Status: open.

### F-06: Delete-then-insert writes are not atomic — HIGH
- Files: `scripts/sync-espn.mjs`:
  - matchups `:748-770`
  - lineups `:350-386`
  - draft picks `:518-522`
  - transactions `:564-570`
- Behavior: each table is cleared, then re-inserted, as two separate HTTP calls. A failure in between (Supabase gateway timeouts have happened: Sep 14 and Dec 6) leaves weeks of matchups or lineups **missing** until the next good run. The live site is protected only because the rebuild runs on success, but `compute-records.mjs` and manual builds can read the gap.
- Fix: move each "replace week" into a Postgres function called through `.rpc()`. One function call is one transaction. Alternatively, upsert on natural keys plus "delete rows not in this batch": add `unique (season_id, week, home_team_id, away_team_id)` on `matchups` (additive migration).
- Depends on: none (same file as F-02/F-04, different behavior). Coordinate the file edits.
- Status: open.

### F-07: `is_championship` is computed as "latest winners-bracket week seen", which is wrong mid-playoffs — HIGH, deadline Dec 24 (semifinal week)
- Files: `scripts/sync-espn.mjs:232-242`, plus anything that reads `is_championship` (`src/lib/data/league.ts:337-381`, `getChampions`, the home page champion section).
- Behavior: ESPN only lists playoff matchups once both teams are known (`:220` filters on that). During the semifinal week (week 16), the latest winners week is 16, so **the semifinal games are flagged `is_championship = true`**. That self-heals one week later only because week 16 is re-synced as "current − 1".
- What to verify when fixing: whether any page shows a "2026 champion" from a non-final flagged game. Champion pages filter locked seasons in places (`league.ts:164-175`), which reduces exposure, but recap and history pages render 2026.
- Fix: compute the championship week from season data: `regular_weeks + ceil(log2(playoff_teams)) * playoff_matchup_period_length` gives week 17 for 2026. Never hardcode it. Unit-test it against 2023 (6 teams), 2024 and 2025 (8 teams).
- Depends on: none.
- Status: open.

### F-08: Locking a season is neither automated nor enforced by the database — HIGH
- Files: `supabase/migrations/*` (no trigger), `RUNBOOK.md:126`, the sync's `is_locked` guard (`:678`).
- Behavior:
  - Invariant #4 is enforced only by `sync-espn.mjs` checking a flag. `backfill-*.mjs`, `update-2026-membership.mjs` and ad-hoc SQL can still mutate a locked season.
  - Nothing sets `2026.is_locked = true` after the final. Until someone does:
    - the home page keeps showing the 2025 champion (`league.ts:164` uses the newest **locked** season)
    - 2026 season records, draft grades and the "completed" record set never appear
    - the sync keeps rewriting the last three weeks
- Fix:
  - An additive migration with a `before insert/update/delete` trigger on matchups, lineup_entries, draft_picks, transactions, teams, scoring_rules and roster_slots. It raises when the parent season `is_locked`.
  - `scripts/lock-season.ts`, which refuses to lock unless every matchup is final and exactly one winners-bracket championship game exists. It then runs grades and records.
  - A RUNBOOK checklist.
  - **Q4:** manual commissioner command or automatic after the final?
- Depends on: F-01 (season resolution), F-07 (correct championship flag), F-03 (2026 points must exist before grading).
- Status: open.

### F-09: Failed syncs can go unrecorded, and "success" is logged before half the job runs — MEDIUM
- Files: `scripts/sync-espn.mjs:645-657` (the `logRun` insert error is ignored), `:774` (success is logged before draft, rosters, stats and transactions run).
- Evidence: the last `failed` row is from 2026-09-14. The Dec 6 failure is absent because Supabase itself was down.
- Fix:
  - Log once at the end with `status: success | partial | failed` and per-step counts.
  - Check the `logRun` error and print it.
  - Keep Discord as the out-of-band signal, and confirm the `DISCORD_UPDATES` secret is set; the workflow skips silently if it isn't.
- Depends on: none.
- Status: open.

### F-10: Player identity linking assumes insert order — MEDIUM (scoring-adjacent)
- Files: `scripts/sync-espn.mjs:324-341`, `:488-503` (`missingIds[i]` ↔ `insertedPlayers[i]`).
- Behavior: PostgREST multi-row insert ordering in `RETURNING` isn't a documented guarantee. If two rows come back swapped, an ESPN player id gets linked to the wrong `players` row, and every future stat line for that player is attributed wrongly.
- Fix: generate the player UUIDs client-side (`crypto.randomUUID()`), insert `players` with explicit ids, then insert `player_external_ids` from the same tuples.
- Depends on: none.
- Status: open.

### F-11: Provider-specific team ids stored in `players.nfl_team`, plus a latent crash — MEDIUM
- Files: `scripts/sync-espn.mjs:320`.
- Behavior:
  - 406 player rows have `nfl_team` set to a numeric ESPN `proTeamId` ("12"), not an NFL abbreviation. That is provider data leaking out of `lib/providers` and inconsistent with the backfilled rows.
  - `entry?.proTeamId !== null` is true when `entry` is undefined, so `String(entry.proTeamId)` would throw.
- Fix: map `proTeamId` to an abbreviation inside the provider. Add a one-off repair for the 406 rows.
- Depends on: F-05 (easiest once the sync uses `lib/providers/espn`).
- Status: open.

### F-12: The "raw ESPN archive" is never kept in CI — MEDIUM
- Files: `scripts/sync-espn.mjs:153-158`, `.github/workflows/sync.yml`.
- Behavior: payloads are written to the runner's disk, which is discarded. There is no `upload-artifact` and no commit. The header comment says they are kept "for debugging and replay", and if they were, F-02 would be recoverable.
- Fix: add an `actions/upload-artifact` step (`data/espn-raw/**`, 90-day retention).
- Depends on: none.
- Status: open.

### F-13: Smaller sync defects — LOW
- `occurred_at` falls back to `now()` when ESPN omits `proposedDate` (`:559`), which is nondeterministic. Store null plus a `data_gaps` note instead.
- Draft placeholder players are named "Unknown" (`:491`) and are never renamed later. There are 0 today, but the path exists. The rosters path should update the names of existing linked players.
- `sync.yml` has no `concurrency:` group, so a manual run can overlap a scheduled one. Add `concurrency: espn-sync`.
- Actions are pinned by tag, not SHA. That's fine for now; Dependabot can manage it.
- Depends on: none.
- Status: open.

---

## 2. Schema, security and documentation

### F-14: Missing constraints — MEDIUM
- No CHECK on `transactions.type`, `sync_runs.status`, `record_definitions.scope` or `direction`.
- No natural-key unique on `matchups` (see F-06).
- No `week > 0` checks.
- All of these can be added as additive migrations. Validate the existing rows first (the queries go in the plan).
- Depends on: F-06 for the matchups unique (same constraint). Otherwise none.

### F-15: Season-exclusion and format rules are hardcoded in code — MEDIUM (violates "Never hardcode a … record definition")
- `PERMANENTLY_EXCLUDED_SEASON_YEARS = [2023]` appears in `scripts/compute-records.mjs:63` and `src/lib/data/records.ts:75`. A third copy is `if (year === 2023) continue` in `src/lib/data/league.ts:871`.
- `src/app/recap/[year]/[week]/page.tsx:7`: `const years = [2024, 2025, 2026]`. 2027 recaps would never build.
- `src/lib/data/league.ts:1205` falls back to an invented 2023 format (`teamCount: 8, matchupPeriodCount: 14, playoffTeamCount: 6`).
- Fix: an additive migration with `seasons.exclude_from_alltime boolean not null default false`. Set it for 2023. Derive the recap years from `seasons`. Use the stored `seasons` columns instead of the fallback.
- Depends on: none.

### F-16: The `public_sync_status` security-definer view is flagged by the Supabase linter — LOW
- This is intentional and documented. Migration `20260101000013_document_sync_status_view_security.sql` is **untracked**: it was applied (the comment exists) but never committed. **Q5:** commit it.
- Cleaner long-term: a one-row `site_status` table, written by the sync and public-read under RLS. That removes the linter ERROR without a definer view.
- Depends on: F-09 (both change how sync status is recorded).

### F-17: AGENTS.md and the docs have drifted from the code — MEDIUM (it misled earlier audits)
- AGENTS.md says Next.js 15; the repo is on 16.3.0, with Dependabot proposing 16.4.5.
- AGENTS.md paths say `lib/...`; the real paths are `src/lib/...`.
- AGENTS.md's auth model (magic link, member/commissioner roles, "everything else requires auth") cannot run on a static export with no server. It is ROADMAP Phase 4 and should be labeled "future".
- ROADMAP 2.1 still says "UNVERIFIED". RUNBOOK lines 77, 93 and 125 say "not yet implemented".
- The ESPN cookie expiry is stated three ways: about 6 days, 30 days, and annual.
- Fix: one docs pass. Note that Devin's fix-log found 5 of 6 past defects were "docs left behind by a code fix", so add a docs check to the verification gate (rule R-04 in section 8).
- Depends on: run last, after the code phases.

### F-18: Exposed credentials in Devin session history — HIGH (security, owner action)
- The Devin session summary `history_553cdee0` (Aug 16) holds a pasted **Supabase access token** (`sbp_…`) and the ESPN `SWID`/`espn_s2` cookies in plain text, at `%APPDATA%\devin\cli\summaries\`. I did not copy them anywhere.
- Action (owner):
  - Revoke that Supabase personal access token (Supabase → Account → Access Tokens) and create a new one if needed.
  - Refresh the ESPN cookies (they also go stale).
  - Consider deleting the summary file. That is your call; I haven't touched it.

---

## 3. Type safety, lint and tests

### F-19: Non-null assertions and unchecked casts despite the "no `!`, no unchecked casts" rule — MEDIUM
- 17 occurrences. `process.env.X!` in all 4 Supabase clients. `rows.get(id)!` in `league.ts:854, 866`. `currentStart!` in `records/engine.ts:202-206`. `m.home!` in `providers/espn/normalize.ts:68-69`. `as Record<string, unknown>` casts in `records.ts`, `as HeadToHeadCell` in `HeadToHeadMatrix.tsx:86`.
- ESLint doesn't enforce the rule.
- Fix:
  - Add `@typescript-eslint/no-non-null-assertion: "error"` and `no-explicit-any: "error"`.
  - Add a Zod-validated `src/lib/env.ts` for the public env.
  - Narrow with guards and Zod `record(unknown)` parsing.
- Depends on: none (touches files F-05 also touches; schedule after P5 or coordinate).

### F-20: Nothing enforces the provider-import invariant — LOW
- Add ESLint `no-restricted-imports` so only `src/lib/providers/**` may import `@/lib/providers/espn*`.
- Depends on: F-05.

### F-21: The test suite doesn't protect what breaks — HIGH (testing)
- E2E: 1 spec, run against `pnpm dev`, not the static export that is actually deployed.
- Sync logic has 0 tests, and that is where F-01, F-02, F-04 and F-07 live.
- Proposed (plan P7; each item gets a subagent validation pass before it is accepted):
  1. **Pure-function unit tests** extracted from the sync: `resolveSyncSeason`, `championshipWeek`, `mapTransactionType`, the transaction upsert keying, per-week stat replacement and player-link tuple building. Fixtures come from the archived ESPN payloads.
  2. **A static-export e2e suite:** `pnpm build`, then serve `out/` with a tiny static server and run Playwright. It should check:
     - every route in the nav, plus one dynamic page per pattern, returns 200
     - no console errors
     - no 404 assets (this would have caught D-03)
     - no horizontal overflow at 375px (D-01, D-02)
     - the champion banner matches the newest locked season
  3. **A data-integrity script** run in `sync.yml` after the sync. It checks:
     - matchup count per week equals teams / 2
     - every final week has `lineup_entries.points` filled (F-03)
     - transaction counts never drop between runs (F-02)
     - exactly one `is_championship` per locked season (F-07)

     This is the never-built Phase 6.4 from Devin's plan.
  4. Optionally, an axe-core accessibility check in the e2e suite (D-10).
- Depends on: (1) waits on the P1–P3 refactors, and is written alongside them. (2) and (3) are independent.

---

## 4. Website design review (live site, 2026-12-08, desktop and 375px mobile)

What works: the Victorian burgundy, gold and charcoal identity is distinctive and consistent, and the type pairing (Cinzel, Playfair, Lora) fits. The champion hero, banners, record cards and disclosures from the Aug plan all shipped. Image alt text is complete. Each page has a single `<h1>`. The footer shows data freshness ("Last updated 2026-12-04").

| ID | Sev | Finding | Suggestion |
|---|---|---|---|
| D-01 | HIGH | **Mobile nav overflows.** At 375px only Home, History, H2H and "Man…" are visible. Records, Draft and Hall of Fame are off-screen, with no menu and no scroll cue. | A `<details>`-based menu below `md` (no JS, works on a static export), or a horizontally scrollable nav with an edge fade. |
| D-02 | HIGH | **The H2H matrix widens the whole page.** `scrollWidth` is 607px at 375px, so everything pans sideways. | Wrap the table in an `overflow-x-auto` container with a sticky first column. Apply the same treatment to the standings and draft tables. |
| D-03 | MEDIUM | **404s on every page with the manager grid.** `marcus.jpg` and `xavier.jpg` don't exist. The initials fallback works, but the console logs errors. Photos are keyed by first name, so a second "Devin" or "Josh" would collide. | Add `franchises.photo_path` (nullable), or generate a build-time manifest of the files in `public/manager-photos/` and only emit `<img>` for files that exist. **Q3:** photos for Marcus and Xavier. |
| D-04 | LOW | Team-name casing is inconsistent: "Justice For Jake" on the banner, "Justice for Jake" elsewhere (a CSS text transform). | Render the stored name everywhere and keep decorative caps to eyebrow labels. |
| D-05 | MEDIUM | The "2025 top finishers" list shows final rank next to regular-season record (#1 at 6-8, #3 at 12-2), which reads as an error. | Label it "Final finish: Champion / Runner-up / 3rd" with "(reg. season 6-8)" in muted text. |
| D-06 | MEDIUM | The `/records` intro is a dense rules paragraph, about 10 lines on mobile, before any record. | Keep one sentence ("All-time records exclude the 2023 inaugural season") and move the methodology into the existing `Disclosure` component. |
| D-07 | LOW | On the home page, "Managers / All managers" leaves out the reigning champion, who is shown above. | Keep the champion in the grid with a small laurel or trophy marker, or rename the heading to "The rest of the field". |
| D-08 | MEDIUM | **No in-season experience.** It is week 13 of 2026, but the home page is entirely 2025: no current standings, no "this week" scores, no playoff race. | Add a "2026 season" module: standings (data exists in `teams`), this week's matchups using `is_final` ("Live" vs final), and a link to the latest recap. During playoffs, a bracket-in-progress view. This is the biggest perceived-freshness win. |
| D-09 | LOW | Footer freshness is a date only. | "Synced Dec 4 · through Week 13". |
| D-10 | MEDIUM | The accessibility pass was never finished (per the Devin history): no contrast audit of small gold-on-charcoal text, nav touch targets about 28px tall, bracket and table mobile strategy undecided. | Add axe to the static e2e suite. Raise nav targets to ≥ 44px. Verify `text-gold-300/400` at small sizes against WCAG AA (4.5:1). |
| D-11 | LOW | `/history/2023` exists twice in the build output: as a static route and inside `/history/[year]` params. The static route wins, so it's harmless, but confusing. | Exclude 2023 from `generateStaticParams` in `history/[year]`. |
| D-12 | — | Carried over from Devin's backlog: draft "By Team" for non-latest years (unverified), per-route OG images, recap bench/start-sit (blocked by F-03), the laurel wreath (reverted after 5 tries, so it needs an acceptance mock first). | Kept in the backlog, with acceptance criteria before any visual work (lesson in section 7). |

---

## 5. Fix order (dependency-driven)

Phases are grouped so files don't collide between parallel agents. Each phase is one mini-plan in `plans/`.

```
## Fix order
### Phase 1 (URGENT, before week 15 starts Dec 17): F-01, F-07, F-09, F-12, F-13          -> plans/P1-sync-season-and-playoffs.md
### Phase 2 (before Dec 24):        F-02, F-04, F-06, F-10                 -> plans/P2-sync-data-integrity.md
### Phase 3:                        F-03 (depends on F-04; Q1 decides engine) -> plans/P3-lineup-points.md
--- UNLOCK POINT A: scripts/sync-espn.mjs findings F-01..F-04, F-06, F-07, F-09, F-10, F-12, F-13 have no pending dependents ---
### Phase 4:                        F-08 (depends on F-01, F-03, F-07), F-14, F-15, F-16 -> plans/P4-schema-lock-and-constraints.md
### Phase 5:                        F-05, then F-11, F-20 (depend on F-05)  -> plans/P5-scripts-to-typescript.md
--- UNLOCK POINT B: scripts/, supabase/ findings complete ---
### Phase 6:                        I-02 (first), F-19, I-08                                    -> plans/P6-type-safety.md
### Phase 7:                        F-21 (unit tests ride along with P1-P3; static e2e + integrity checks here) -> plans/P7-tests.md
### Phase 8 (parallel with P4+):    D-01..D-11                              -> plans/P8-design.md
### Phase 10 (parallel, any time): I-07 dependency upgrades -> plans/P10-dependencies.md
### Phase 9 (last):                 F-17 docs pass, F-18 owner action
--- UNLOCK POINT C: audit complete ---
```

**Timeline note.** The 2026 playoffs are weeks 15, 16 and 17, with Sunday slates on Dec 20, Dec 27 and **Jan 3, 2027**. Week 17 is mostly played in January, so F-01 has to land before then or the championship is never synced. P1 should land before week 15 and P2 before the semifinals, or the 2026 season ends with missing transactions and a broken January sync.

---

## 6. How the mini-plans are written for SWE-2 High

What I found (sources at the end):
- SWE-2 is Cognition's execution model with selectable effort levels. In Devin's own planner/executor split, a stronger model plans and reviews and SWE-2 does the bulk of the edits.
- The repo history shows Devin succeeds when it has phased plans with a verification gate, "constraints carried forward", and validation against real data. It drifts when it has open-ended visual work, stale docs, or claims it didn't verify (section 7).

So every plan in `plans/`:
1. **Is self-contained.** It repeats the invariants it touches, so a fresh SWE-2 context doesn't need this whole report.
2. **Names exact files and line anchors**, and says what not to touch.
3. **Breaks the work into small numbered steps**, each ending in a check Devin can run with `py tools/agents/coord.py` or `pnpm …`. No step needs judgment about league rules; those are listed as **STOP and ask** conditions.
4. **Has acceptance tests first.** They are the tests to write (or the SQL to run read-only) that prove the fix, with expected numbers taken from the live DB today.
5. **Ends with the verification gate** (`pnpm typecheck && pnpm lint && pnpm test && pnpm build`), plus the docs grep from rule R-04.
6. **Includes coordination steps:** check, claim, release, and stage files by name only. Never commit without the owner.
7. **Is reviewed before execution.** A Claude subagent validates each plan's test section before Devin runs it, as you asked. The Opus 5.5 Devin review pass is optional and adds a second opinion.

---

## 7. Devin history: what carries forward

From 7 Devin session summaries, 5 plans and the `.devin` notes (full digest in the session scratchpad; the key points are here):

- **Shipped from plan-d79a9fe7:** Phases 0–4, recap pages, the default OG image, H2H, Hall of Fame, the draft board, the 2023 page, sortable standings and the playoff ladder.
- **Partial or not done:**
  - Per-route OG images and recap start/sit (blocked by F-03).
  - The accessibility pass (D-10) and the Phase 6.4 integrity checks (F-21).
  - The injury vs bye split. The data can't support it, so it stays a labeled approximation.
  - Trade grading (the table exists, no job). Auth and roles (Phase 4).
- **Unverified:**
  - Draft "By Team" for non-latest years.
  - The division-winner asterisk.
- **Rules and decisions the owner has given (do not regress):**
  - 2023 is excluded from all-time records and H2H.
  - Playoff records count the winners bracket only.
  - Streaks may cross seasons. Ties produce co-holders.
  - Keep the Victorian palette.
  - Sitewide noindex.
  - Keep the league's self-deprecating voice.
  - A new owner on an old ESPN slot is a new franchise.
- **ESPN quirks that have bitten before:**
  - D/ST `pointsOverrides["16"]`.
  - Defense bands are 0/1 flags.
  - PostgREST caps reads at 1000 rows, so paginate.
  - In-progress weeks report 0-0 with `is_final = false`.
  - GitHub cron runs start 4–7 hours late.
  - A static export doesn't rebuild when the DB changes.
  - A wrong `vars`/`secrets` context expands to an empty string.
- **Process lessons:**
  - Docs left stale after code fixes caused 5 of 6 past defects.
  - Visual iteration with no acceptance criteria wasted 5 commits.
  - Devin once claimed to have viewed images it hadn't.
  - One-off `inspect-*.mjs` scripts were left behind.
  - Compaction lost detail in long sessions, so keep plans short and per-phase.

---

## 8. Skills, rules and memories created from this audit (drafts, uncommitted)

| Kind | Path | Purpose |
|---|---|---|
| Skill (Claude + Devin) | `.claude/skills/ffl-sync-safety/` (with `reference/`) | How to change the ESPN sync safely: season resolution, per-week fetches, atomic replace, the ESPN quirks list, and a checklist |
| Skill | `.claude/skills/ffl-audit/` | How to run the next integrity audit: the finding format, the read-only SQL probes used here, and the fix-order template |
| Skill | `.claude/skills/swe2-plan-writer/` | How to write a mini-plan Devin (SWE-2 High) can execute, with a template and a worked example (P1) |
| Rules | `.claude/rules/*.md` and mirrored `.devin/rules/*.md` | R-01 season from data, never the clock; R-02 no season-wide deletes; R-03 one implementation per algorithm; R-04 docs grep in the verification gate; R-05 visual work needs acceptance criteria |
| Memories | Claude memory folder (user, feedback, project entries) | Owner preferences, the playoff calendar deadline, the Devin cost rule, the Library-access limitation |

---

## 8b. Validation of the plans (subagent review, 2026-12-08)

A separate Claude subagent reviewed every plan's tests against the code. Its corrections are in each plan under "Corrections from the test-plan review". The main ones:
- **P1:** tests no longer pass trivially. Season choice is now "oldest unlocked season" plus a source guard against getFullYear. Dry-run is enforced by a write guard. sync_runs.message has a JSON contract.
- **Vitest:** don't add an include (it would drop every src test).
- **P2:** a partial unique index can't be an upsert target (use a plain unique constraint). Supabase branches have no prod data, so idempotency is checked with JSON --out diffs or a local Supabase with a dump.
- **P3:** fill bench and IR points too, because draft grades sum every row. The starter-sum check becomes permanent (integrity script and lock gate).
- **P4:** the trigger must RETURN OLD on delete and check both the old and new season. Don't lock wards. canLock() is pure and testable.
- **P5:** run with 
ode --conditions=react-server --experimental-strip-types. The provider also leaks proTeamId and lacks retries. Diff the stat maps before deleting either copy.
- **P6/P7:** nv.ts must read literal process.env.NEXT_PUBLIC_* fields. Mutation checks run in a scratch copy, never the shared checkout. The P7 integrity script is required before week 15.

## 8c. Devin Opus 5.5 review: done (2026-12-08)

The one-time paid pass the owner approved ran read-only. The full text is in `devin-opus-review.md`. Devin couldn't reach the database or a browser, so I re-checked its key claims myself.

**Verdicts:**
- AGREE on every F- and D- finding.
- Severity changes: F-07 drops to **MEDIUM** (the flag self-heals and only locked seasons feed champion pages, but the P4 lock gate still depends on it). F-11 drops to **LOW** (the crash path can't happen; the data leak is the real issue). D-08 is scheduled after P1–P4.
- **F-12's fix changes.** The repo is **PUBLIC** (verified with `gh`), so uploading raw `mTeam` payloads as an artifact would publish member names and owner GUIDs. Strip `members` and `owners` before archiving, or keep the archive elsewhere.

**New findings from Devin** (my verification in brackets):

| ID | Sev | Finding |
|---|---|---|
| M-01 | HIGH | Site reads hit the 1,000-row cap. Same as I-02 for `lineup_entries` [**confirmed**: 1,115 / 1,108 / 1,103 rows]. The `players` part is **not** true today [the table has 406 rows], but it will be once history grows, so page every read anyway. |
| M-02 | HIGH→MEDIUM | `compute-draft-grades.mjs:292-295` reads `players` unpaginated [under the cap today, 406 rows; a latent risk]. |
| M-03 | MEDIUM | Locking a new season **rewrites older seasons' draft grades**. The regrade curve pools every locked season, 2023 included (8 teams, different scoring). **Owner decision Q8:** freeze grades per season, or accept the drift? Must be decided before P4's `lock-season` runs grading. |
| M-04 | MEDIUM | Transaction types are probably misclassified. ESPN waiver/trade status is on `transaction.type`, not `items[].type`. The 9 rows (3 adds, 6 drops, 0 waivers) fit that. Fix it before any backfill. Trade lifecycle records may need dedupe. |
| M-05 | MEDIUM | Unmapped stats are silently dropped, and nothing checks rule coverage [today all 2026 rule keys are mapped, 0 unmapped]. Add the guard anyway. |
| M-06 | HIGH | **A week can be replaced with nothing.** An ESPN 200 with empty rosters (expired cookies) wipes that week's lineups, and transactions the same. Atomic RPCs don't stop that, so add a "refuse to shrink" guard. |
| M-07 | LOW | The season-wide `draft_picks` delete cascades to `draft_pick_grades`. Upsert on `(season_id, overall_pick)` instead. |
| M-08 | MEDIUM | `compute-records.mjs:433-439` delete-then-insert isn't atomic either. |
| M-09 | MEDIUM | `careerRecords`, `bestWinPercentage` and `easiestScheduleAllTime` exist **only** in the `.mjs` and are untested. P5c has to port them first. |
| M-10 | MEDIUM | Raw archives can leak personal data in a public repo (see F-12). |
| M-11 | HIGH if done wrong | The new RPCs are executable by `PUBLIC` by default, and the anon key ships in the site. Keep `security invoker` and `revoke execute … from public, anon, authenticated`. |
| M-12 | LOW | Matchup period vs scoring period are conflated. That's fine while `playoff_matchup_period_length = 1`; STOP if it ever isn't. |

Also: `bestWinPercentage` hardcodes `games >= 14` (add it to F-15). The `sync-espn.mjs` header comment is stale (add it to F-17). Secrets in git history [**checked**: no `sbp_` token and no real `espn_s2` value in any commit; the only hits are code templates and this report's own mention].

Devin's top 5:
1. F-01 with a stale-season guard.
2. F-02 + M-04 + M-06.
3. F-03/F-04 with M-05 and K/DST fixtures.
4. The lock, only after M-03 is decided.
5. Pagination.

Its plan corrections are in each plan under "Corrections from the Devin Opus review".
## 8d. Folded in from the project-page code integrity audit (2026-12-08)

That audit is in the repo at `Anthropic Read Plan Audits/2026-12-code-integrity-audit.md` on branch `claude/project-thread-job6vi`. It agrees with F-01, F-05, F-06, F-08, F-13 (concurrency) and F-15 (recap years). It adds these, which this audit missed:

### I-02: Manager pages silently drop lineup rows past 1,000 — HIGH (wrong numbers on live pages today)
- Files: `src/lib/data/league.ts:535` (`getManagerDetail` reads `lineup_entries` with `.in("team_id", teamIds)` and no paging). The all-players query (~line 950) will cross the cap later.
- Evidence (verified 2026-12-08): the top 3 franchises have **1,115, 1,108 and 1,103** lineup rows. Supabase returns at most 1,000, so top scorers, favorite player, strongest position and players rostered are already undercounted for them.
- Fix: one shared `fetchAllRows()` paging helper in `src/lib/data` for every growing table (`lineup_entries`, `players`, `draft_picks`, `matchups`). Better: a SQL view of per-manager totals. That also removes the long `.in()` id lists (URL length).
- Depends on: none. Moved into **P6** as its first, highest-priority item.

### I-07: Out-of-date Next.js and sharp; 47 Dependabot alerts — MEDIUM
- `pnpm audit` shows 22 production advisories (5 critical), mostly `next@16.3.0`. GitHub shows 47 alerts. Most only matter on a running Next server, but they do run at build time.
- Fix: upgrade `next` and `eslint-config-next` to ≥ 16.4.5 and `sharp` to ≥ 0.35.5. Dependabot branches already exist. Zod v4 waits for a planned migration. New plan **P10**.

### I-08: An empty env value still gives a green build — MEDIUM
Merged into P6 `env.ts`: Zod `min(1)` and URL checks with literal `process.env.NEXT_PUBLIC_*` reads.

### I-L1 / I-L2: Sync smaller defects — LOW (added to P2)
- `getTeams` uses `??` after `.join(" ").trim()`, so the `Team N` fallback never fires on an empty string. Use `||`.
- An unmatched ESPN team id gives a vague not-null error. Check it and name the team.
- `logRun` stamps `started_at` and `finished_at` at the same moment. Record the real start (added to P1 step 4).
- `src/sanity.test.ts` is a leftover placeholder. Remove it in P7, with the owner's OK.

Also from that audit: the sync's stat-id map matches `mappings.ts` exactly. P5's "diff the maps first" check should therefore pass, but still run it.
## 9a. Owner decisions (2026-12-08 12:49 UTC)

| Q | Decision |
|---|---|
| Q1 lineup points | **Option A:** compute with `computePoints` from `stat_lines`, with ESPN `appliedTotal` as the cross-check. |
| Q2 transaction backfill | **Yes, if ESPN still serves the data.** 2026 weeks 1–13, and 2023–2025 if available. STOP and report what ESPN returns. Never fabricate. |
| Q3 photos | Yes. The owner will supply the Marcus and Xavier photos later. |
| Q4 season lock | **Detected automatically, locked only with the owner's approval.** After the last scheduled game of the season, plus the following Wednesday for stat corrections, the system checks the `canLock` gates. If they pass, it puts the season in a temporary lock (the sync stops writing it) and asks the owner. Only with the owner's approval does it set `is_locked = true` and run grades and records. |
| Q5 migration 13 | Commit it. |
| Q6 TS runner | Built-in `node --experimental-strip-types`. No `tsx`. |
| Q8 draft grades | **Freeze.** A season's grades never change after it locks. The regrade curve for a newly locked season may use earlier seasons, but it never rewrites their rows. |
## 9. Questions for the owner

1. **Q1 (F-03):** For 2026 lineup points, should they be computed by our engine from `stat_lines` (recommended, with ESPN as cross-check), or should ESPN's `appliedTotal` be stored as-is?
2. **Q2 (F-02):** Should I backfill 2026 transactions (weeks 1–13) from ESPN? And do you want 2023–2025 transactions backfilled too, if ESPN still serves them?
3. **Q3 (D-03):** Do you have photos for Marcus Faison and Xavier Faison?
4. **Q4 (F-08):** Should a season lock be a manual commissioner command, or automatic once the final is final?
5. **Q5 (F-16):** Should the untracked migration 13 be committed (it is already applied)?
6. **Q6:** Which approach for the scripts in P5: `node --experimental-strip-types` (no new dependency, recommended) or `tsx` (a new dev dependency)?
7. **Q8 (M-03):** When a season locks, should draft grades for earlier seasons stay frozen? Or is it OK that they shift as the regrade curve pools more seasons?
8. **Q7 (F-18):** Will you revoke the old Supabase access token that's in the Devin history?

## Sources
- Devin MCP server: https://docs.devin.ai/work-with-devin/devin-mcp
- SWE-2 planner/executor split: https://www.deeplearning.ai/the-batch/one-agent-works-another-directs and https://cognition.com/blog/2
