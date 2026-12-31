---
plan: PO1
audit: live-data incident 2026-12-15 (2026 week 15 stored as regular season)
executor: Devin, model swe-2-high (free)
depends_on_plan: none
deadline: merged before the Fri Dec 18 6:00 AM ET sync (hard deadline: before the Mon Dec 21 night sync, when week 15 goes final)
status: draft, awaiting owner approval
---

# PO1: Store playoff games as playoff games, even when ESPN's tag is missing

## What happened (checked 2026-12-15, read-only)
- `seasons` 2026: regular_weeks 14, playoff_teams 8, so week 15 is playoff round 1 and week 17 is the final.
- `matchups` 2026 week 15: 5 rows, all `is_playoff = false`, `playoff_bracket = null`, `is_final = false`. 2023-2025 weeks 15-17 are all tagged correctly (they came from the one-off `mMatchupScore` backfill, not from the weekly sync).
- Week 15 was first written by the manual sync run 49544688846 at 7:54 AM ET Dec 15 (log: "current week 15 ... Wrote 10 teams and 15 matchups for weeks 15, 14, 13"). That is ~8 hours after Monday Night Football ended, ESPN had already moved to period 15, and the pairings are real bracket pairings (top 8 records in 4 games, the two 4-9 teams in the 5th). The bracket existed; the sync didn't see a tier on it.
- Cause in code: `scripts/sync-espn.mjs` `getMatchups()` (~line 346) sets `isPlayoff` and `playoffBracket` **only** from `m.playoffTierType`. The sync fetches `view=mTeam&view=mMatchup` (~line 910). The only payloads we have that prove the tier is present are `mMatchupScore` (`data/espn-raw/2025/matchup-score.json`: 70 `NONE`, then WINNERS_BRACKET / WINNERS_CONSOLATION_LADDER / LOSERS_CONSOLATION_LADDER). There is no test or archived payload showing `mMatchup` carries it, and this is the first time the weekly sync has ever written a playoff week.
- Not yet proven: whether `mMatchup` omits the field or ESPN tags it late. Step 0 settles that. The fix below is right either way.
- Why it matters beyond the home page: `updateTeamRecords()` (~line 815) counts every `is_playoff = false` game into teams' W-L and points. Once week 15 goes final (Mon Dec 21 night sync), playoff and consolation results would be added to the 2026 regular-season records, standings and compute-records categories.

## Invariants this plan touches
- Season and week come from data (`seasons` row, ESPN `currentMatchupPeriod`), never the clock.
- No season-wide deletes; weeks are replaced only through `sync_replace_week`. Shrink guard stays.
- Never write a locked season (2023-2025 are locked; 2023 is a pure archive and never counts toward records).
- No `!` non-null assertions, no `any`. One implementation per algorithm: put the new logic in `scripts/lib/sync-helpers.mjs` and import it.
- Coordination: check and claim before editing, stage files by name, **do not commit**. The owner reviews the diff first.

## Files
- Edit: `scripts/sync-espn.mjs` (`getMatchups`, `syncMatchupsAndTeams` views + step status), `scripts/lib/sync-helpers.mjs`, `scripts/lib/sync-helpers.test.ts`, `.claude/skills/ffl-sync-safety/reference/espn-quirks.md` (new row 17).
- Do NOT touch: `src/lib/scoring/engine.ts`, `src/lib/providers/espn/normalize.ts` (unused by the sync; note it in the UPDATE instead), any migration, any locked-season data, `.github/workflows/*`, the home page components.

## Step 0: confirm the cause (read-only, run on the owner's PC by the Remote Control session, not Devin)
1. `gh run download 49544688846 -n espn-raw-49544688846 -D .agents/tmp/po1`
2. `node -e "const j=require(process.argv[1]);const s=(Array.isArray(j)?j[0]:j).schedule.filter(m=>m.matchupPeriodId===15);console.log(s.length, s.map(m=>m.playoffTierType))" <path to the *team-matchup.json file>`
3. Same league, today, one fetch each with `view=mMatchup` and `view=mMatchupScore` (cookies from .env.local), printing week 15's `playoffTierType` values. Print counts only, never members/owners.
- If `mMatchup` has no tier and `mMatchupScore` has it: cause confirmed, go on.
- If both have `WINNERS_BRACKET` today but the archived payload had none: ESPN tagged late. Go on anyway (the guard below still matters), and note it.
- If the archived payload already had `WINNERS_BRACKET`: STOP. The bug is elsewhere; report to Claude.

## Acceptance tests (write first; each must fail on today's code)
In `scripts/lib/sync-helpers.test.ts`, for a new exported `classifyPlayoff(matchups, { regularWeeks })` (input: normalized matchups with `week` and raw `tier`):
1. Week 15, tier `undefined`, regularWeeks 14 -> `isPlayoff: true`, `playoffBracket: null`, and the week is reported in `untagged` (e.g. `{ untaggedWeeks: [15] }`).
2. Week 15, tier `WINNERS_BRACKET` -> `isPlayoff: true`, `playoffBracket: "winners"`; `LOSERS_CONSOLATION_LADDER` -> `losers_consolation`; `WINNERS_CONSOLATION_LADDER` -> `winners_consolation`.
3. Week 14, tier `NONE` or missing -> `isPlayoff: false`, bracket null, not untagged.
4. Week 14 with tier `WINNERS_BRACKET` (ESPN and season row disagree) -> throws, naming the week.
5. Replay: 2025 weeks 1-17 from `data/history/matchups-by-season.json` with their tiers -> output brackets equal the stored ones exactly (15 playoff rows: 7 winners, 5 winners_consolation, 3 losers_consolation; 70 regular).
6. Existing `flagChampionship` tests still pass; a week 17 `winners` game is the championship only when it is `isPlayoff`.

## Steps
1. Add `classifyPlayoff` to `sync-helpers.mjs`: `isPlayoff = week > regularWeeks`; bracket from the existing tier map; collect weeks where `isPlayoff` and the tier is missing/`NONE`; throw if `week <= regularWeeks` and the tier is a bracket. Move `mapPlayoffTier` there too. Check: `pnpm vitest run scripts/lib/sync-helpers.test.ts` -> new tests pass.
2. In `syncMatchupsAndTeams`, fetch `["mTeam", "mMatchup", "mMatchupScore"]` (only if step 0 showed `mMatchup` lacks the tier; otherwise leave the views). Pass `season.regular_weeks` into `getMatchups` and use `classifyPlayoff`. Check: `node scripts/sync-espn.mjs --dry-run` on the PC prints week 15 with 5 playoff matchups (4 winners, 1 losers_consolation) and writes nothing.
3. If any target week is untagged: still write the rows (`is_playoff = true`, so they stay out of regular-season records), log `WARN: ESPN gave no playoff tier for week W`, and mark the matchups step as not ok so the run is `partial` and Discord says so. Do not guess brackets from seeds: ESPN `playoffSeed` in our 2024/2025 history does not match the real bracket.
4. Add quirk row 17 to `espn-quirks.md` with the date and what step 0 found.

## Verification gate
`pnpm typecheck && pnpm lint && pnpm test && pnpm build`, then the R-04 docs grep:
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
A separate subagent checks the new tests fail on the old code, aren't tautologies, and hold no secrets.

## After merge (owner approves each by card)
- Run the sync once by hand (`gh workflow run sync.yml`). It rewrites weeks 15, 14, 13 through `sync_replace_week`; no hand-written SQL is needed.
- Read-only check: `select week, is_playoff, playoff_bracket, count(*) from matchups m join seasons s on s.id=m.season_id where s.year=2026 and week>=14 group by 1,2,3;` -> week 14: 5 regular; week 15: 4 winners + 1 losers_consolation.
- 2026 team W-L unchanged from today (10-4, 9-5, 8-6, ...), the home page shows round 1 games and 8 teams "still alive", and the home e2e test passes.

## STOP and ask the owner if
- Step 0 shows the tier was present in the archived payload.
- ESPN's tiers for 2026 would change any 2023-2025 row, or any write would touch a locked season.
- The dry run shows a count other than 5 week-15 matchups, or any week-14 row turns into a playoff game.

## Done when
Tests and gate pass, the diff is staged (not committed), claims are released, and Devin sends Claude an UPDATE with files changed, step 0's output, and the dry-run counts.
