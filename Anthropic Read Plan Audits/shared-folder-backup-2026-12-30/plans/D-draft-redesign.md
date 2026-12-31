---
plan: D1 + D2 + D3, Draft regrade v2 and Draft page redesign
author: Claude (planner/auditor)
executor: Devin, model swe-2-high (free). Three separate sessions, in order D1 -> D2 -> D3.
auditor: Claude + blind subagent (Devin weekly utilization >= 95%)
deadline: D1 must be merged AND its regrade written to the DB before the 2026 season lock
  (Discord "ready to lock" Jan 4-8, 2027). After the lock, grades freeze (owner decision Q8).
status: APPROVED by owner 2026-12-11 (answers below). D1's DB write needs a separate owner OK.
---

# Draft regrade v2 + Draft page redesign

## Owner decisions (2026-12-11)
1. **Grade each pick against its own position.** Today's Regrade pools every position into one
   expected-points-by-round curve. Result: QBs average VOE +64, and 38 of 57 drafted QBs got an A,
   while TE (-15) and K (-14) average below zero.
2. **Undrafted gems:** top 3 QB and top 5 Flex (RB/WR/TE) per season. Only count players rostered for
   at least 4 weeks, ranked by points while rostered. We only have stats for rostered weeks, so the
   list is "best undrafted pickups".
3. One list per season.
4. Extras: a draft report card per manager per year, the steal and the bust of each draft, who picked
   up each undrafted gem and in which week, and a **best drafter / worst drafter** record.

## Invariants (repeat, do not skip)
- Scoring is data: season points come from stored `lineup_entries.points`. Never recompute fantasy
  points and never hardcode point values.
- Locked seasons (2023-2025) are read-only. D1's one-time rewrite of their `draft_pick_grades` rows goes
  through the documented bypass (RUNBOOK.md "Correcting data inside a locked season (bypass)") ONLY
  after the owner approves the dry-run diff. STOP before any write.
- `src/lib/grading/draftGrades.ts` and `scripts/compute-draft-grades.mjs` mirror each other. Change
  both, and add a parity test that runs both on the same fixture and compares the output.
- TypeScript strict, no `any`, no `!`. Static export. Stage by name, use worktree
  `.worktrees\draft-dN`, branch `claude/draft-dN`. Never merge.
- Note: the main checkout has uncommitted edits to compute-draft-grades.mjs from another thread. Work
  only from origin/main in the worktree, and do not touch the main checkout.

## Style (from the Managers redesign, owner-approved)
- Cards: `rounded-xl border border-gold-500/25 bg-gradient-to-br from-burgundy-800/60 via-charcoal-700 to-charcoal-800 p-5`
- Eyebrow: `text-[11px] uppercase tracking-widest text-gold-400`; title `font-subheading text-lg text-ivory`
- Glory/shame eyebrows like the Hall of Fame: "Hall of glory" / "Hall of shame".
- A lone last card in a row is centered: `flex flex-wrap justify-center gap-4` with fixed card widths.
- Phone: 0 overflow at 375, controls >= 40px (`max-md:min-h-10`), tables in `ScrollTable`.

---

## D1: Regrade v2 (position-adjusted), one session

### Formula (implement exactly; any doubt -> STOP)
For each graded pick (player_id not null, season points not null):
1. **Positional slot.** Within its season, rank the picks at that player's position by overall_pick:
   QB1 = the first QB taken, QB2 = the second, and so on. Do the same for RB, WR, TE, K and DST.
2. **Season scale.** 2023 used different scoring rules, so points are normalized per season:
   `scale(season) = mean season_points of all graded picks that season / mean over all graded picks
   of all curve seasons`, and `adjPoints = season_points / scale(season)`.
3. **Expected curve per position.** For each position, average adjPoints by positional slot, pooled
   across all curve seasons (the same seasons as today: all locked seasons, plus --year).
   Smooth with the existing pool-adjacent-violators (non-increasing) using sample counts as weights.
   Any slot beyond the last one with at least 2 samples uses that last slot's value.
4. **VOE** = adjPoints - expected(position, slot), then rescaled back into that season's points:
   `voe = (adjPoints - expected) * scale(season)`, so the number shown reads as points for that season.
5. **Letter grade:** percentile of VOE within the season's draft class (the same `percentileRank`
   and the same percentile bands as the Draft Night Grade). It is no longer fixed point bands.
6. `expected_points` stores `expected * scale(season)`. `regrade_rank` is unchanged (VOE rank within
   the season).

Do NOT change the Draft Night Grade.

### Files
Edit: src/lib/grading/draftGrades.ts, src/lib/grading/types.ts (if needed),
src/lib/grading/draftGrades.test.ts, scripts/compute-draft-grades.mjs. Update the module doc comment
and the "How Regrade is calculated" text in src/app/draft/page.tsx and the manager page Disclosure
(one sentence each).
Create: scripts/compute-draft-grades.parity.test.ts (imports both and runs them on the same fixture).
Do NOT touch: migrations, sync-espn, lock-season, the scoring engine.

### Steps
1. **Tests first** (draftGrades.test.ts), on a small fixture of 2 seasons:
   - A QB and an RB with the same points and round: the RB's VOE no longer equals the QB's
     (they are graded against their own positions).
   - QB1 scoring exactly the expected QB1 value gets VOE 0.
   - Season scale: doubling every point in season A leaves the season-A letter grades unchanged.
   - Percentile bands: the top VOE in a season of 20 picks gets A+, the bottom one F.
   - The PAV curve is non-increasing per position; a sparse slot falls back to the last slot with
     2 or more samples.
   - A null season_points pick gets null voe/grade and does not affect the curve.
   Run them and show they fail on main.
2. Implement in TS, then mirror it in .mjs. The parity test must pass.
3. **Dry run, no writes:** `node --env-file=.env.local scripts/compute-draft-grades.mjs --dry-run`
   for 2023-2025, plus `--dry-run --year 2026`. Produce `.agents/draft-v2/regrade-diff.csv` with
   year, round, pick, player, position, old_voe, new_voe, old_grade, new_grade. Also write a summary
   in `.agents/draft-v2/summary.md`: grade counts by position (old vs new), average VOE by position
   (the new average should be close to 0 for every position), and the 10 biggest changes.
4. **STOP.** Send Claude the summary. The owner must approve the regrade before any DB write.
5. After approval (separate instruction): rewrite the 2023-2025 rows through the locked-write bypass,
   in one transaction, and verify the row counts (136 / 170 / 170) and a checksum of
   (draft_pick_id, regrade_grade) against the CSV. 2026 is written by the normal lock flow later.

### D1 acceptance
- Average VOE per position within +/-10 points for every position, across 2023-2025.
- Share of A grades (A+, A, A-) per position between 15% and 35%.
- Gate green, parity test green, dry-run diff reviewed by the owner.

---

## D2: Draft page redesign, one session (after D1 merges; it reads stored grades)

### Layout (src/app/draft/page.tsx, src/components/DraftBoardTabs.tsx, new components as needed)
Header: h1 "Draft History", tagline "Every pick, every steal, every regret.", and a Disclosure
"How the grades work" with the regrade text from D1 plus the existing Draft Night text.

The existing year tabs stay. Inside each year, in this order:
1. **Steal and bust** cards (two cards, centered): eyebrow "Hall of glory · Steal of the draft" /
   "Hall of shame · Bust of the draft". Title = player, line = "{manager} · Rd {r} (#{pick}) ·
   {season pts} pts · {VOE:+} vs expected". Steal = max VOE that season; bust = min VOE.
2. **Report cards**: one card per manager that season, sorted by score. Score = mean VOE
   percentile of that manager's graded picks; letter from the same percentile bands.
   Each card shows the photo, name, letter grade (large), "{n} picks · best: {player}". Mark the top
   card "Best drafter {year}" and the bottom one "Worst drafter {year}".
3. **Undrafted gems**: two lists side by side (stacked on phone), "Top QBs" (3) and "Top Flex" (5).
   Each row: player, position, points while rostered, "Picked up by {manager}, week {w}" where
   manager/week = the team holding him in his earliest week in lineup_entries that season.
   Rules: undrafted = player_id not in that season's draft_picks; weeks rostered = count of distinct
   weeks he appears in lineup_entries that season (any team), and he must have at least 4;
   points = for each week, the MAX points across his lineup rows that week (this avoids double counting
   a mid-week move), summed over weeks; tiebreak by name.
   Caption: "Points while on a league roster. Players nobody picked up aren't tracked."
4. **The board** (the existing table per team or round): restyle only (gradient container, eyebrow
   headers). Keep every column.

Data: add `getUndraftedGems(year)` and `getDraftReportCards(year)` to src/lib/data/league.ts, with the
math in pure helpers in src/lib/draft/summary.ts (+ tests). Read lineup_entries with fetchAllRows.

### D2 tests
- Unit (summary.ts): the 4-week minimum excludes a 3-week player; per-week MAX de-duplicates a player
  on two teams in one week; ranking and tiebreak; the report card average and letter.
- e2e: /draft at 1280 shows steal + bust cards and at least 8 report cards for 2025; the 2025 Top QB
  list has 3 rows and Top Flex has 5; at 375 there is 0 overflow. Show that they fail on main.
- Data check (record it in the report): the 2025 lists match a SQL query run in the session.

---

## D3: Best / worst drafter record, one session (after D2)
- Add two build-time career records to the Hall of Fame Career section (same mechanism as PR 26's
  build-time career records): **Best drafter** (Hall of glory) and **Worst drafter** (Hall of shame).
  Value = the mean of a manager's yearly report-card scores across graded seasons, requiring
  2 or more graded seasons; show "{score} avg draft grade over {n} drafts". Top-5 toggle like the
  other records.
- Add the yearly best/worst drafter as an Accolade badge? NO. Owner did not ask; do not add.
- Tests: unit test for the career average and the 2-season minimum; an e2e check that both records
  render on /hall-of-fame.

---

## STOP and ask (all plans)
- Any write to Supabase (D1 step 5 needs the owner's explicit OK).
- Any league-rule question (for example how keepers count; today keepers are draft picks).
- Any number that changes outside the grades.

## Gate (each plan)
`pnpm typecheck && pnpm lint && pnpm vitest run --exclude ".agents/**" && pnpm build`, then e2e.
R-04 docs grep: `grep -rn "regrade\|Regrade\|VOE\|draft grade" -i AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
and fix anything that now describes the old formula.
