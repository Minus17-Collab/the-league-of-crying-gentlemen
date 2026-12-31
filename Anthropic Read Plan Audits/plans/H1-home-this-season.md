> SUPERSEDED 2026-12-14: merged into H-home-redesign.md (plan of record). Kept for reference only.

---
plan: H1
audit: 2026-12-full-audit (D-07, D-08)
executor: Devin, model swe-2-high (free)
findings: D-07, D-08
depends_on_plan: none
deadline: before week 15 games (Thu Dec 17) if possible; the playoff phase must work from the first week-15 sync
status: draft, awaiting owner approval
mockup: https://claude.ai/artifact/32QpbYx4bQ6HufdnH1FNor (phone, regular season)
---

# H1: The home page shows the current season, and keeps the reigning champion in the managers grid

## Context you need (nothing else is assumed)
- The home page (`src/app/page.tsx`) shows only the last *locked* season: champion hero, banners, a managers grid
  that leaves the reigning champion out, "2025 top finishers", past champions. Nothing from 2026.
- 2026 in the DB as of 2026-12-14: `seasons.is_locked=false`, `regular_weeks=14`, `playoff_teams=8`, 10 teams,
  `playoff_matchup_period_length=1`. Weeks 1–13 all `is_final`; week 14 has 5 matchups, `is_final=false`,
  scores `0.00`. No playoff (`is_playoff`) matchups yet. `teams.final_rank` and `teams.playoff_seed` are NULL for
  every 2026 team (ESPN fills them only at season end).
- The site is a static export, rebuilt after each successful ESPN sync (Fri ~6am, Mon/Tue ~1am ET). So "live"
  means "as of the last sync": `getLastSuccessfulSyncAt()` in `src/lib/data/league.ts:146` gives that time.
- The order rule "record (win %, a tie = half a win), then points for" already exists in TWO copies:
  `src/components/SortableStandings.tsx:42-59` and `src/app/history/page.tsx:24-31`. The /history/[year] page
  labels it "Ordered by record, then points for. Not official seeding until the season ends." This plan makes
  ONE implementation (R-03) and uses it in all three places.
- Invariants: no scoring computed here (points come from stored `matchups`/`teams` columns); no hardcoded
  league values (use `seasons.playoff_teams` and `regular_weeks`, never `8` or `14`); no `any`, `@ts-ignore`,
  or `!`; Server Components by default; dates displayed in US Eastern.
- Coordination: `py tools/agents/coord.py check --as devin <files>` then `claim` before editing; stage nothing,
  never commit.

## Files
- Create: `src/lib/season/current.ts`, `src/lib/season/current.test.ts`,
  `src/components/home/SeasonNow.tsx`, `e2e/home-season.spec.ts`
- Edit: `src/lib/data/league.ts` (add one function, ~after `getMostRecentCompletedSeason` line ~200),
  `src/app/page.tsx`, `src/components/SortableStandings.tsx` (use the shared order only),
  `src/app/history/page.tsx` (use the shared order only), `ROADMAP.md` (one line)
- Do NOT touch: `scripts/**`, `supabase/**`, `src/lib/scoring/**`, `src/lib/grading/**`,
  `src/lib/providers/**`, any other page, `AGENTS.md`.

## Pure logic (src/lib/season/current.ts): write the tests first
```ts
export type SeasonPhase = "regular" | "playoffs" | "offseason";
export type GameStatus = "final" | "in_progress" | "upcoming";
export function winPct(w: number, l: number, t: number): number;          // (w + t/2)/(w+l+t), 0 when no games
export function orderStandingsSoFar<T extends { wins: number; losses: number; ties: number | null; pointsFor: number; name: string }>(rows: T[]): T[];
                                                                             // win% desc, then pointsFor desc, then name asc
export function gameStatus(g: { isFinal: boolean; homeScore: number | null; awayScore: number | null }): GameStatus;
                                                                             // final if isFinal; in_progress if either score > 0; else upcoming
export function currentWeek(weeks: { week: number; allFinal: boolean }[]): number | null;
                                                                             // lowest week not all final; if every week is final, the highest; null if none
export function seasonPhase(args: { isLocked: boolean; currentWeek: number | null; regularWeeks: number }): SeasonPhase;
                                                                             // offseason if locked or no week; playoffs if currentWeek > regularWeeks; else regular
```
Acceptance tests (each must fail before the module exists; then pass):
1. `orderStandingsSoFar` on the 2026 rows below returns exactly this order (DB 2026-12-14):
   Swift Like Taylor 9-4 1742.32; Straight Outta Burrow 8-5 1749.58; Ik you ceedees nutz 8-5 1504.24;
   Meaty Men 8-5 1458.70; Kupp My Balls 7-6 1609.70; The McCaffreynators 7-6 1550.52; The Uncle Rico's 6-7 1356.44;
   Its Allen The Hips 5-8 1414.88; From The IR With Love 3-9-1 1351.92; Dashboarded 3-9-1 1338.28.
2. A 3-9-1 team ranks above a 3-10-0 team (tie = half a win). Equal record and PF → name order.
3. `gameStatus`: final beats scores; `{false, 0, 0}` → upcoming; `{false, 0.4, 0}` → in_progress; nulls → upcoming.
4. `currentWeek([{1,true},…,{13,true},{14,false}])` → 14; all final → highest week; `[]` → null.
5. `seasonPhase`: locked → offseason; week 14 of 14 → regular; week 15 of 14 → playoffs; null week → offseason.
6. `SortableStandings` and `history/page.tsx` import `winPct`/`orderStandingsSoFar` from here; their own
   copies are deleted (grep `function winPct` in `src/` → only `src/lib/season/current.ts` and
   `src/lib/managers/summary.ts`, which is a different, rivalry win %; leave it).

## Data (src/lib/data/league.ts): `getCurrentSeasonSnapshot()`
Returns `null` when the newest season that has teams is locked (off-season). Otherwise:
```ts
{
  year: number; regularWeeks: number; playoffTeamCount: number;
  phase: "regular" | "playoffs";
  week: number;                       // currentWeek()
  isChampionshipWeek: boolean;        // any of this week's games has is_championship = true
  syncedAt: Date | null;              // getLastSuccessfulSyncAt()
  games: { status: GameStatus; home: Side; away: Side }[];   // that week's matchups, winners bracket only in playoffs
  standings: TeamSeasonRecord[];      // orderStandingsSoFar(getStandings(year))
  lastFinalWeek: number | null;       // for the "Last week's recap" link (/recap/{year}/{week})
}
type Side = { teamId: string; franchiseId: string; name: string; managerName: string; record: string; score: number | null };
```
Read only stored columns. Reuse `getStandings`, `getFormat`, `getLastSuccessfulSyncAt`; one extra query on
`matchups` for the season (`week, is_final, is_playoff, playoff_bracket, home/away team ids, scores`).
In the playoffs phase, `games` = that week's `playoff_bracket = 'winners'` matchups only.
Check (read-only SQL, expected on 2026-12-14): week = 14, 5 games, all `upcoming`, phase `regular`.

## UI
### SeasonNow (`src/components/home/SeasonNow.tsx`, server component), placed right after the logo
Match the mockup. Acceptance criteria:
- Root `section` with `data-testid="season-now"`, `aria-labelledby` its `h2` ("2026 Season"; year from data).
  Border `border-2 border-gold-500`, `bg-charcoal-700`, `rounded-xl`, padding `p-4 sm:p-6`.
- Subtitle: regular → "Week {week} of {regularWeeks}"; week == regularWeeks adds " · regular season finale".
  Playoffs → "Playoffs · Round {week - regularWeeks}"; if that round is the last one (`is_championship`): "Championship".
- "This week" list: one row per game, `data-testid="season-game"`, both team names (truncate, `min-w-0`), each
  side's record, a status pill (`Final` / `In progress` / `Upcoming`) with text, not colour alone; scores shown
  with one decimal only when status is not `upcoming`. Caption "Updated {syncedAt in US Eastern, e.g. Fri 6:02am}".
- Link "Last week's recap (week N) →" to `/recap/{year}/{N}` when `lastFinalWeek` exists.
- Regular phase: "Standings so far" `ol`, one `li` per team `data-testid="season-standing"`, rank, team,
  manager, record, PF (one decimal, thousands separator). After row `playoffTeamCount` insert
  `li[data-testid="playoff-line"]` reading "Playoff line"; the caption reads "Top {playoffTeamCount} make the
  playoffs". Teams below the line use `text-ivory/70`. Footnote: "Ordered by record, then points for. Not
  official seeding until the season ends." Link "Full {year} standings and schedule →" to `/history/{year}`.
- Playoffs phase: replace the standings list with "Still alive" (teams in this round's winners-bracket games)
  and "Eliminated" (other playoff teams), plus the link "Full bracket →" to `/history/{year}#playoffs`.
- Layout: below `md` one column; at `md`+ "This week" and the standings side by side (`md:grid-cols-2`).
- Every link a tap target ≥40px on phones (`max-md:min-h-10 max-md:inline-flex max-md:items-center`, as today).
- Off-season (`null` snapshot): render nothing.

### Managers grid (`src/app/page.tsx`)
- Show ALL active managers (drop `otherManagers`); the reigning champion's card first, with border
  `border-gold-300` and a pill "Reigning champ" (`data-testid="reigning-champ-pill"`). Nothing else changes.

## e2e (e2e/home-season.spec.ts), at 375px and 1280px
1. `[data-testid=season-now]` visible; `h2` text matches `/^\d{4} Season$/`.
2. While the 2026 regular season is current: 10 `season-standing` rows; `playoff-line` is the 9th `li`
   (i.e. after 8 rows); 5 `season-game` rows. (Guard with `test.skip` when the card says Playoffs.)
3. Managers grid contains `reigning-champ-pill` exactly once, in the first card.
4. `document.documentElement.scrollWidth <= clientWidth` at 375px (no sideways scroll).
5. Screenshot check by Claude at 375px and 1280px against the mockup.

## Steps
1. Claim the files above. Check: `py tools/agents/coord.py check --as devin <files>` exits 0.
2. Write `current.test.ts` (tests 1–5). Check: `pnpm vitest run src/lib/season` → fails (module missing).
3. Write `current.ts`. Check: `pnpm vitest run src/lib/season` → all pass.
4. Point `SortableStandings.tsx` and `history/page.tsx` at the shared functions. Check: `pnpm vitest run` → all pass; grep from test 6.
5. Add `getCurrentSeasonSnapshot()`. Check: `pnpm typecheck` passes.
6. Build `SeasonNow.tsx`, wire it into `page.tsx`, change the managers grid. Check: `pnpm build` passes.
7. Write `e2e/home-season.spec.ts`. Claude runs e2e (static build) and takes the screenshots.
8. ROADMAP.md: one line under the home page / D-08 entry saying the current-season card exists.

## Verification gate
pnpm typecheck && pnpm lint && pnpm test && pnpm build
grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules

## STOP and ask (send Claude a QUESTION) if
- any league rule is needed beyond this plan (tiebreakers, division winners, byes, "clinched" markers): do NOT invent one;
- the DB shows something different from "Context" (e.g. week 15 matchups already exist, `playoff_seed` is set);
- a change would touch a file in "Do NOT touch", any migration, or any write to Supabase.

## Done when
Unit tests + gate pass; e2e written; claims released; UPDATE sent to Claude with the files changed and the
2026 order the page shows; nothing staged or committed.
