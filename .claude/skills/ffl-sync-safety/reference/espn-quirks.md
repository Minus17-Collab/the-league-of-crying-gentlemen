# ESPN and platform quirks that have bitten this project

Each line is a past bug, a cause, and what to do instead. Add new ones at the top, with a date and a commit.

| # | Quirk | What happened | Do instead |
|---|---|---|---|
| 1 | Views return only the current scoring period unless you pass `scoringPeriodId` | The transaction sync wiped 2026 history down to week 13 (audit F-02). Stat corrections for prior weeks were never captured (F-04). | Loop the weeks with `scoringPeriodId=W`. |
| 2 | `mRoster` per period has no actual stats (`statSourceId 0`) | All 2,216 2026 `lineup_entries.points` were NULL (F-03). | Compute points with `computePoints` from `stat_lines`, or read `mBoxscore` per period. |
| 3 | A live week reports 0-0 with `winner: "UNDECIDED"` | Phantom ties everywhere (fixed in a0b56d4). | Check `is_final` everywhere. |
| 4 | Playoff matchups are listed only once both teams are known | Semifinals were flagged `is_championship` during semifinal week (F-07). | Derive the championship week from the season row. |
| 5 | The NFL season crosses Jan 1 | `getFullYear()` resolves 2027 and the sync dies before the final (F-01). | Use ESPN `seasonId` plus the DB's unlocked season. |
| 6 | D/ST `pointsOverrides["16"]` | Misread twice: first zeroed, then over-applied to return TDs. | Treat it as D/ST-specific only when key 16 differs from base points. |
| 7 | Defense PA/YA bands arrive as 0/1 flags | The threshold logic was wrong. | Use flag × points, like every other stat. |
| 8 | `teamId` is a recycled slot, not an identity | Owners changed between seasons. | Resolve franchises by owner GUID (`espn_owner_ids`). A new owner gets a new franchise. |
| 9 | PostgREST returns at most 1000 rows | Validation silently truncated. | Paginate with `.range()`. |
| 10 | GitHub cron starts 4–7+ hours late | An hour-based DST guard skipped every run for 3 weeks. | Match `github.event.schedule`. |
| 11 | A static export doesn't rebuild when data changes | The site stayed frozen after a sync. | `gh workflow run deploy.yml` after a successful sync (needs `actions: write`). |
| 12 | A missing `vars`/`secrets` key expands to an empty string | A green build served a broken site. | Validate env with Zod at startup. |
| 13 | Supabase or ESPN return transient 502/503/504 | A sync failed once. | `fetchWithRetry` with backoff, already in place. |
| 14 | Writing `sync_runs` fails when Supabase is down | The Dec 6 failure was never logged (F-09). | Check the error, exit non-zero, rely on Discord. |
| 15 | A 200 response with empty data (expired cookies, private league) | Would wipe a week's lineups through delete-then-insert (Devin review M-06) | Use a shrink guard before every replace |
| 16 | Waiver/trade status lives on `transaction.type`, not `items[].type` (to verify on a payload) | 2026 transactions show 0 waivers (M-04) | Classify from `transaction.type`; dedupe trade lifecycle records |
| 17 | view=mMatchup omits schedule[].playoffTierType; view=mMatchupScore carries it (verified 2026-12-15: week 15 = 4 WINNERS_BRACKET + 1 LOSERS_CONSOLATION_LADDER; week 14 = NONE) | Week 15 of 2026 was stored as 5 regular-season games | Fetch mMatchupScore; isPlayoff = week > regular_weeks; an untagged playoff week is written with a null bracket and makes the run partial |
