## Verdicts

I could not query the database because the Supabase MCP server failed to list its tools. I also had no browser, so I did not look at the site. Where a verdict rests on Claude's live-DB numbers or on the visuals, I say so. Every code citation below was read in this session.

| ID | Verdict | Notes |
|---|---|---|
| F-01 | AGREE, CRITICAL | `sync-espn.mjs:660`, `:684`. On Jan 1 the run may fail one step before "Season 2027 not found". `seasons/2027` 404s, the code falls back to `leagueHistory`, which likely returns `[]`, and `unwrapHistory` then gives `undefined`, so `settings.status` throws a TypeError at `:664`. Either way it exits 1. The fix in P1 needs the corrections below. |
| F-02 | AGREE, CRITICAL | `:542-570`. The type classification is probably wrong too (M-04). Fix it **before** any backfill, or the backfill writes mislabeled history. |
| F-03 | AGREE, HIGH | I rely on Claude's DB evidence. For option (a), add a rule-coverage guard (M-05). The fixtures must include K and D/ST. |
| F-04 | AGREE, HIGH | `:400` calls `espn(year, ["mBoxscore"])` with no `scoringPeriodId`. `:413` takes the first matching week. The fix should also filter the schedule to `matchupPeriodId === W`. |
| F-05 | AGREE, HIGH | The drift has already happened. `compute-records.mjs:250-280` (`careerRecords`, `bestWinPercentage`, `easiestScheduleAllTime`) has no counterpart in `src/lib/records/engine.ts`, which ends at `:370`. Those production records are untested (M-09). |
| F-06 | AGREE, HIGH | Add `compute-records.mjs:433-439` (`replaceResults`, delete then insert, run every sync) to the scope. Atomicity alone does not stop data loss: replacing a week with an empty set is still loss (M-06). |
| F-07 | AGREE, but MEDIUM | `:232-242`. Quarterfinal games are also flagged during week 15. The flag self-heals, and the code I read does not use it for unlocked seasons. `compute-records` never reads `is_championship`, and the champion queries use locked seasons. The fix still matters because the P4 lock gate depends on it. |
| F-08 | AGREE, HIGH | The trigger must not cover `record_results` or `draft_pick_grades`. See M-03 before `lock-season` runs grading. |
| F-09 | AGREE, MEDIUM | `:645-657`, `:774`. The `catch` at `:791-797` also logs `seasonId: null`. |
| F-10 | AGREE, MEDIUM | `:331-341`, `:494-503`. |
| F-11 | AGREE, but LOW | The crash at `:320` can't happen in practice. `missingIds` is built from the same `teamRosters`, so `entry` is never undefined. The data leak (numeric `proTeamId` stored in `players.nfl_team`) is the real issue. |
| F-12 | AGREE BUT FIX CHANGE | Uploading `data/espn-raw/**` puts the `mTeam` payload (member names, owner SWID GUIDs) into an artifact. Free GitHub Pages usually means a public repo, and public-repo artifacts can be downloaded by any signed-in GitHub user. Check the repo's visibility first. Strip `members` or restrict access (M-10). |
| F-13 | AGREE, LOW | `sync.yml` has no `concurrency:` block, confirmed. |
| F-14 | AGREE, MEDIUM | Confirmed. `matchups` has no unique constraint (`0004_gameplay.sql:5-18`), and there is no CHECK on `transactions.type`. |
| F-15 | AGREE, add items | Also hardcoded: `bestWinPercentage` uses `r.games >= 14` (`compute-records.mjs:278`), a record definition. The streak descriptions say "2024→2025 season boundary" (`:297-298`), which will go stale. |
| F-16 | AGREE, LOW | |
| F-17 | AGREE, add item | `sync-espn.mjs:8-11` says it "does not yet write stat lines or transactions". It writes both (`:399`, `:537`). |
| F-18 | AGREE, HIGH | Also run a read-only `git log -S "sbp_"` / `-S "espn_s2="` to confirm no token reached git history. Claude didn't report checking. |
| F-19 | AGREE, MEDIUM | I confirmed `league.ts:854`, `:866` and `records/engine.ts:202-206`. |
| F-20 | AGREE, LOW | |
| F-21 | AGREE, HIGH | |
| D-01 | AGREE (not seen) | |
| D-02 | AGREE (not seen) | |
| D-03 | AGREE | Verified: `public/manager-photos/` has 8 files, with no `marcus.jpg` or `xavier.jpg`. A build-time manifest beats a schema column; it needs no migration. |
| D-04 | AGREE (not seen) | |
| D-05 | AGREE (not seen) | |
| D-06 | AGREE (not seen) | |
| D-07 | AGREE (not seen) | |
| D-08 | AGREE, but schedule after P1–P4 | It's a feature, not a defect. A bracket-in-progress view would read `is_championship` and so depends on F-07. |
| D-09 | AGREE | |
| D-10 | AGREE | |
| D-11 | AGREE | |
| D-12 | AGREE | |

## Missed findings

**M-01: Site reads hit the 1000-row PostgREST cap without paginating. HIGH (wrong numbers, silently).**
- `src/lib/data/league.ts:535-537` reads `lineup_entries` `.in("team_id", teamIds)` for one franchise's teams across **every** season, with no `.range()` and no `.order()`. At about 16 rows × 17 weeks × 3 seasons, plus 2026, that is more than 1000. The result is silently truncated, and which rows go is arbitrary. That feeds the manager page's top scorers, favorite player, unique players rostered, strongest position and best/worst picks.
- `league.ts:950` reads the whole `players` table unpaginated. The 2026 sync alone created 406 players (F-11 evidence), so the table is likely over 1000. Draft-board picks beyond the cap then render with a null player name.
- `league.ts` has no `.range(` anywhere.
- Verify: `select count(*) from players;` and lineup row counts per franchise.

**M-02: `compute-draft-grades.mjs:292-295` also reads `players` unpaginated. HIGH.**
ADP name matching (`:330`) then runs against a partial player list. Picks get `adp_at_pick = null`, which the `data_gaps` note reports as "no ADP match". The lineup read in the same file does paginate (`:305`).

**M-03: Locking a new season rewrites the draft grades of older locked seasons. MEDIUM (spirit of invariant #4).**
- `computeRegrade(gradablePicks)` (`:379`) pools every locked season into one per-round curve (`:111-129`), then upserts all rows (`:402-408`).
- When 2026 locks, `expected_points`, VOE and grades change for 2023–2025.
- The curve also pools 2023, which had 8 teams and different scoring, with the 10-team seasons. In 2023 a given round covers different overall picks.
- Owner decision: freeze grades per season, or accept the drift. This must be decided before P4's `lock-season` runs grading.

**M-04: The transaction type is probably misclassified. MEDIUM (needs one payload check).**
- `sync-espn.mjs:526-535` looks for `TRADE`/`WAIVER` among the **item** types. As far as I know, ESPN items are `ADD`/`DROP`/`LINEUP`, and waiver/trade status lives on `transaction.type` (`WAIVER`, `FREEAGENT`, `TRADE_ACCEPT`, …). Confirm this against a real payload before relying on it.
- If that's right, a waiver claim with a drop is stored as `"drop"`. Claude's evidence fits: 9 rows, 3 adds, 6 drops, 0 waivers.
- The provider uses a different rule again (`src/lib/providers/espn/normalize.ts:135-140`).
- The trade lifecycle (proposal, accept, uphold) may produce several executed records with different ids. P2's per-id upsert would then count one trade more than once.

**M-05: Unmapped stats are silently dropped, and nothing checks that the rules are covered. MEDIUM (scoring).**
- `sync-espn.mjs:445-446`: `if (!statKey) continue;`.
- Neither stat map has ESPN ids 120–122 (points allowed total and the 18–27 bands) or 131 (yards allowed 300–349). A grep for them across `scripts/`, `src/lib/` and `supabase/` found nothing.
- That is harmless only while the 2026 rules score those bands as 0. `computePoints` would score any unmapped rule key as 0 without warning.
- Add a guard: every `scoring_rules.stat_key` for the season must be a value in the stat map, or STOP.

**M-06: A week can be replaced with nothing. HIGH (data loss).**
- `syncRosters` deletes the week (`:350-355`) before checking that ESPN returned any rosters. A 200 response with empty `teams` (for example, expired cookies on a private league) wipes the week's lineups.
- Transactions are the same (`:564`).
- Draft picks are guarded (`:473`).
- P2's atomic RPC doesn't help here. It needs a "refuse to shrink" guard: 0 rows, or more than an X% drop against the existing count, means abort.

**M-07: The season-wide `draft_picks` delete cascades into grades. LOW now, HIGH on any unlock-and-resync.**
- `sync-espn.mjs:518` deletes the season's picks, and `draft_pick_grades.draft_pick_id` has `on delete cascade` (`0006_grading.sql:13`).
- Today that is harmless. If a locked season is ever unlocked (or bypassed with P4's GUC) and re-synced, its grades are wiped.
- Upsert on the existing `unique (season_id, overall_pick)` (`0004_gameplay.sql:53`) instead. This also breaks rule R-02.

**M-08: The `compute-records` rewrite is not atomic. MEDIUM.**
`compute-records.mjs:433-439` runs every sync. A mid-run failure leaves definitions empty, and any push-triggered deploy then publishes empty `/records` sections.

**M-09: Production-only record logic with no tests. MEDIUM.**
`compute-records.mjs:254-280` and `:250-252` exist only in the `.mjs`. P5c's "delete the mirror" would drop them, or the acceptance diff would fail with no explanation.

**M-10: The raw-archive artifact may publish personal data. MEDIUM (security, applies to the F-12 fix).** See the F-12 verdict above.

**M-11: The P2 RPC is callable with the public anon key. HIGH if done carelessly.**
- Postgres grants `EXECUTE` to `PUBLIC` by default. The anon key ships in the static bundle (`deploy.yml:40`).
- With `security invoker`, RLS stops the writes (no write policies, `0008_rls.sql:96-99`).
- An executor who switches to `security definer` because RLS "gets in the way" would let anyone rewrite matchups.

**M-12: Matchup period and scoring period are treated as the same. LOW (latent).**
- `weeks` comes from `currentMatchupPeriod` (`:747`) and is passed as `scoringPeriodId` (`:251`, `:783`), while `matchups.week` stores `matchupPeriodId` (`:222`).
- This is only correct while `playoff_matchup_period_length = 1`.
- P1's `championshipWeek` multiplies by `periodLength`, which gives a scoring period, not a matchup period id.

## Plan corrections

**P1**
1. **Pre-check before coding:** run `select year, is_locked from seasons`. If any season other than 2026 is unlocked, STOP. "Oldest unlocked" would otherwise start syncing 2023 or 2024.
2. **A stale unlocked season must fail loudly.** If 2026 is never locked, "oldest unlocked" syncs 2026 forever and 2027 never syncs. Throw when more than one season is unlocked and the older one is past its final period.
3. **Remove the contradiction.** Step 2 says "no mismatch check; don't add one", but the STOP list says to stop if `seasonId` differs. Pick one. I recommend asserting `settings.seasonId === year`.
4. **`championshipWeek`:** add `STOP if playoff_matchup_period_length ≠ 1` (M-12). Test 5 only passes because there are 14 regular weeks.
5. **Test 7 is circular.** The historical `is_championship` flags were probably written by the same "last winners week" logic. Also check that the winner of the flagged game is the season's rank-1 team.
6. **Exit code on `partial` (step 4).** A non-zero exit skips `compute-records` and the rebuild (`sync.yml:87`, `:101` run only on success), so a transactions hiccup would freeze playoff scores on the site.
   - Fail hard only when the matchups step fails, and never continue to rosters after a matchups failure.
   - Notify Discord for a partial run separately.
7. **Dry-run guard:** implement it at the `global.fetch` layer: reject anything that isn't GET/HEAD to `SUPABASE_URL`. Proxying the query-builder chain is easy to get wrong, especially `.rpc()`.
8. **Expected values:** "5 matchups per week" holds for regular weeks only. If P1 runs on or after Dec 17, use per-week counts taken from the DB.

**P2**
1. Add the M-06 shrink guard as a unit-tested helper, plus a STOP condition.
2. Replace "first run backfill" with an explicit `--backfill-transactions` flag that the owner runs once. SWE-2 can't infer "first run".
3. Fix M-04 classification and trade dedupe **before** the backfill. STOP if one ESPN trade shows up more than once. Confirm whether transactions from before week 1 (period 0) need fetching.
4. `matchups_natural_uidx` is an expression index, so it can't be an `onConflict` target either (same 42P10 problem). Treat it as a guard only.
5. RPC: keep `security invoker`. Add `revoke execute … from public, anon, authenticated; grant execute … to service_role`. Add an acceptance test: calling it with the anon key is denied (M-11). The RPC must check the lock through `seasons.year` for `stat_lines`, which has no `season_id`.
6. Test 2: also filter `schedule` by `matchupPeriodId === W`.
7. Test 4 ("> 9") is weak. Require more than one distinct week (most weeks with activity) and a "count never decreases" check.
8. Script tests: add `// @vitest-environment node`, because `vitest.config.ts:8` sets jsdom globally. Use `node:crypto`'s `randomUUID`.

**P3**
1. Option A first asserts that rules are covered (M-05).
2. Test 1 needs one fixture each for QB, K and D/ST. That covers the D/ST `pointsOverrides["16"]` quirk and defense bands stored as 0/1 flags.
3. Test 4 is a trap. `compute-draft-grades` loads **locked seasons only** (`:274-277`), so `--year 2026` prints "nothing to grade". The plan must say that `--dry-run --year` bypasses the locked filter in memory only.
4. Correction 4 says "STOP unless on bye", but no bye data source is named. Use "list them and always STOP".

**P4**
1. Acceptance 1 is vacuous on an empty branch. A row-level trigger doesn't fire on 0 rows. Seed a locked season plus a matchup first, and assert the row count is above 0 before the update.
2. Explicitly exclude `record_results`, `draft_pick_grades`, `data_gaps` and `sync_runs` from the trigger. Consider blocking changes to a locked `seasons` row other than the `is_locked` flip.
3. `lock-season` runs grading, so STOP on M-03 first.
4. Document that unlocking and re-syncing wipes transactions and draft grades (M-07, F-02).

**P5**
1. P5c: first port M-09's functions into `engine.ts` with tests.
2. P5d: the "identical 2023–2025" check breaks if 2026 locks in between (M-03). Freeze the set of locked seasons used for the comparison.
3. Add `verbatimModuleSyntax: true`. Strip-types needs `import type` for type-only imports, or the import fails at runtime. Check that TypeScript is 5.8 or later before using `erasableSyntaxOnly`, and STOP if it isn't.
4. P5e: "same counts as P1's dry run" isn't deterministic on live data. Add a replay-from-archive mode and compare against the same payload.
5. Add the transaction-type divergence (M-04) to the stat-map diff list in correction 5.

## Top 5 priorities

1. **F-01 with P1 corrections 1–3**, landing before the first January run (Fri Jan 1, 2027): the season taken from data, a pre-check that only 2026 is unlocked, and a loud failure on a stale unlocked season.
2. **F-02 + M-04 + M-06**: stop the season-wide transaction wipe, fix the classification before backfilling, and add the shrink guard on every replace-week write.
3. **F-03 + F-04 with M-05**: per-week stat lines, a rule-coverage guard and K/DST fixtures, then fill 2026 points (all rows). This must happen before any lock.
4. **F-08 lock, after M-03 is decided and with P4 correction 1.** Lock only once week 17 is final and the starter-sum check returns 0 rows.
5. **M-01 + M-02 pagination**: cheap to fix, and wrong today on manager pages, the draft board and Draft Night grades.
