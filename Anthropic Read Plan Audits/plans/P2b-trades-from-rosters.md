---
plan: P2b
audit: full-audit-2026-12 (follow-up to P2, found by the P2 backfill review on 2026-12-09)
executor: Devin, model swe-2-high (free)
findings: P2-R1 (trade parties wrong), P2-R2 (trades missing / false), P2-R3 (trade players empty)
depends_on_plan: P2 (merged in PR 23)
deadline: before the week-15 sync if possible; not blocking playoffs
status: approved by owner via thread 2026-12-09; no commits or DB writes until the owner approves the trade list
---

# P2b: Build trade rows from roster changes, not from ESPN's trade vote records

## Context you need (nothing else is assumed)
- `buildTransactionRows` in `scripts/lib/sync-helpers.mjs` (~line 330-420) turns ESPN `mTransactions2`
  records into `transactions` rows. Waivers/adds/drops are correct (verified exactly against ESPN for 2024).
  **Trades are wrong**:
  - ESPN's `TRADE_UPHOLD` record is a **league member's vote** (this league lets members vote to
    uphold/veto). Its `teamId` is the voter, not a trading team. The code ranks UPHOLD highest and uses
    the voter as `team_id`.
  - The original `TRADE_PROPOSAL` (with the traded players) is usually **not returned** by ESPN for
    executed trades, so `details.items` is empty and the counterparty is guessed.
  - `TRADE_ACCEPT` records usually have `status` undefined; their `teamId` IS a trading team
    (the one that accepted), and `relatedTransactionId` is the trade's id (the proposal id).
  - An ACCEPT does not prove the trade went through (it can be vetoed later).
- **Ground truth = weekly rosters.** `view=mRoster&scoringPeriodId=W` gives each team's roster for week W
  (and without `scoringPeriodId`, the latest roster). A player who is on team A in one snapshot and on
  team B in the next, **and was not picked up by B through an executed WAIVER/FREEAGENT ADD**, moved by
  trade. Claude checked this on 2026-12-09 for all 4 seasons: every such move lines up with an ACCEPT
  record, and the 2026 result matches ESPN's own activity feed exactly.
- DB as of 2026-12-09 05:10 UTC: transactions 2023=172, 2024=171, 2025=192 (no trades: held back),
  2026=139 incl. **1 wrong trade row** (external_id `369ce151-97b6-4bec-a1cb-32803daf6260`, an UPHOLD
  vote id, teams 2 vs 6; real trades that week were 6<->7 and 2<->5).
- Invariants this plan touches:
  - No season-wide deletes (R-02). The only delete allowed is the explicit list of stale trade
    external_ids for one season, in the one-off backfill tool, behind a flag, printed in `--out` mode first.
  - Locked seasons (2023-2025): only `transactions` rows may be written. Nothing else.
  - No `any`, no `!`, no `@ts-ignore`. JSDoc types in `.mjs` must satisfy `pnpm typecheck`.
  - Provider IDs (ESPN team/player ids) stay in `details`, never in new columns.
- Coordination: `py tools/agents/coord.py check --as devin <files>` then `claim` before editing; stage
  by name only; **do not commit**; release when done; send Claude an UPDATE.

## Files
- Edit: `scripts/lib/sync-helpers.mjs`, `scripts/lib/sync-helpers.test.ts`, `scripts/sync-espn.mjs`
  (only `syncTransactions`, ~line 560-610), `scripts/backfill-transactions.mjs` (exists, uncommitted,
  written by Claude: read it fully first).
- Create: `scripts/lib/__fixtures__/trades/` small synthetic JSON fixtures if you want (no `memberId`,
  no names, no SWID/espn_s2).
- Do NOT touch: migrations, `src/**`, `compute-*.mjs`, `.github/**`, anything under `.agents/` except via coord.py.

## Design (implement exactly this)

### New pure function in `sync-helpers.mjs`
```
/**
 * @param {Array<{ week: number | null, payload: { teams?: Array<{ id: number, roster?: { entries?: Array<{ playerId: number }> } }> } }>} snapshots
 *        ordered oldest -> newest; week null = "latest" (no scoringPeriodId), always last
 * @param {...({ transactions?: EspnTransaction[] } | EspnTransaction[])} txPayloads   same input as buildTransactionRows
 * @returns {{ rows: TransactionRow[], unmatchedMoves: TradeMove[], unusedAccepts: string[] }}
 */
export function buildTradeRows(snapshots, ...txPayloads)
```
1. Dedupe transactions by id (same as `buildTransactionRows`).
2. `explained` = map of `${playerId}>${toTeamId}` -> ADD weeks (scoringPeriodIds) for every item
   with `type === "ADD"` on an EXECUTED, non-pending WAIVER or FREEAGENT record (records with no
   scoringPeriodId explain nothing). Review fix: the weeks matter — a later ADD must not hide an
   earlier trade move (2025 trade 843e2f35 / player 4241416).
3. For each consecutive snapshot pair (a, b): for every player on team A in a and team B in b with
   A !== B, A and B both non-zero, and no ADD week for `${player}>${B}` in `explained` inside
   [a.week, b.week ?? a.week + 1] inclusive -> a move. Group moves by
   (pair index, sorted team pair) -> one `TradeMove` = `{ fromWeek: a.week, toWeek: b.week ?? a.week + 1,
   teams: [lo, hi], items: [{ playerId, fromTeamId, toTeamId }] }`. Keep chronological order
   (pair index, then lo, then hi).
4. Candidates: group all `TRADE_*` records by trade id = `relatedTransactionId ?? id`. A group is a
   candidate only if it contains at least one `TRADE_ACCEPT` record (any status). For each candidate keep:
   accept team ids, accept `scoringPeriodId`s, latest accept `proposedDate`, and `itemTeams` = every
   non-zero `fromTeamId`/`toTeamId` on any item of any record in the group.
5. Match each TradeMove in order to the unused candidate that satisfies ALL of:
   - some accept team id is in `move.teams`;
   - some accept `scoringPeriodId` is `move.fromWeek` or `move.toWeek`;
   - `itemTeams` is empty or a subset of `move.teams`.
   If several qualify, pick the one with the latest accept `proposedDate`. Mark it used.
   No candidate -> push the move to `unmatchedMoves` (no row).
6. For each matched move, emit **two rows, one per side** (the grading schema already expects one row
   per side sharing `details.trade_id`). For side S, other side O:
   - `externalId: \`${tradeId}:${S}\``, `type: "trade"`, `teamExternalId: String(S)`,
     `counterpartyExternalId: String(O)`, `faabSpent: null`,
   - `week`: the max accept `scoringPeriodId` of the candidate,
   - `occurredAt`: ISO of the candidate's latest accept `proposedDate`,
   - `details`: `{ transactionId: tradeId, espnType: "TRADE", trade_id: tradeId, tradeGroupId: tradeId,
     source: "roster-diff", acceptIds: [...], received: [playerIds with toTeamId === S],
     sent: [playerIds with fromTeamId === S], items: move.items }`.
7. `unusedAccepts` = trade ids of candidates never matched (vetoed, failed, or pre-season trades the
   rosters can't show).

### Change `buildTransactionRows`
Stop emitting trade rows: skip every `TRADE_*` record. Remove the now-dead trade grouping code
(`TRADE_RANK`, `tradeRootId`, `tradeCounterpartyExternalId`) only if nothing else uses them
(`grep -n` first). `classifyTransaction` keeps returning `"trade"` (tests rely on it).

### `sync-espn.mjs` `syncTransactions`
Fetch `mRoster` snapshots for weeks `max(1, min(fetchWeeks) - 1)` .. `max(fetchWeeks)` plus one
latest snapshot (no `scoringPeriodId`; add a small `espnLatest(year, view)` next to `espnForWeek`).
Rows = `buildTransactionRows(...payloads)` + `buildTradeRows(snapshots, ...payloads).rows`.
Log `unmatchedMoves.length` and `unusedAccepts.length` in the existing log line. Upsert unchanged.
Never delete in the sync.

### `backfill-transactions.mjs`
- Fetch snapshots for weeks 1..lastWeek, plus latest.
- Add trade rows from `buildTradeRows`; keep `--skip-trades`.
- New flag `--replace-trades`: compute `stale` = this season's existing `type = 'trade'` external_ids
  NOT in the new row set; delete exactly those ids (`.delete().eq("season_id", id).in("external_id", stale)`)
  before the upsert. Without the flag, never delete.
- `--out` file becomes `{ rows, staleTradeIds, unmatchedMoves, unusedAccepts }`, and the console line
  prints the trade list: `trade <id> wk<w>: <S> <-> <O> (<n> players)`.

## Acceptance tests (write first in `sync-helpers.test.ts`; each must fail on today's code)
Use synthetic team ids/player ids. Snapshots are `{ week, payload: { teams: [{ id, roster: { entries: [{ playerId }] } }] } }`.
1. **Voter is not a party.** ACCEPT (team 2, rel "R", wk5) + UPHOLD votes by teams 2, 6, 7 (EXECUTED);
   rosters wk4: team2 has 101, team7 has 202; wk5: team2 has 202, team7 has 101.
   -> 2 rows: `R:2` (counterparty "7", received [202], sent [101]) and `R:7` (counterparty "2"). No row mentions team 6.
2. **Waiver pickup is not a trade.** Player 303 on team 3 in wk4, team 4 in wk5, plus an EXECUTED WAIVER
   with item `{type:"ADD", playerId:303, toTeamId:4}` -> 0 rows, 0 unmatchedMoves.
3. **Item-bearing candidate for other teams is skipped.** Move 3<->7 (wk3->4); candidate A = executed
   ACCEPT team 3 wk4 with item 3->10; candidate B = ACCEPT team 7 wk4. -> matched to B; A in unusedAccepts.
4. **Latest accept wins a tie.** Move 5<->10 (wk4->5); candidates C (ACCEPT team 10, wk4, proposedDate t)
   and D (ACCEPT team 10, wk5, proposedDate t+9 days). -> matched D; C in unusedAccepts.
5. **Unmatched move is reported, not written.** Move 1<->8 with no ACCEPT -> 0 rows, 1 unmatchedMove.
6. **Accept without roster move** -> 0 rows, id in unusedAccepts.
7. **Latest snapshot** (week null) after wk14: move appears only there -> toWeek 15, matched by accept wk15 (or wk14).
8. **buildTransactionRows emits no trades** for a full PROPOSAL/ACCEPT/UPHOLD lifecycle. Update the old
   trade tests at ~line 369-445 to the new behavior (do not delete coverage of add/drop/waiver).

## Live check (read-only, `--out` mode; expected numbers from Claude's check on 2026-12-09)
`node --env-file=.env.local scripts/backfill-transactions.mjs --year <Y> --out <scratch>/p2b-<Y>.json`

| Season | Trades (rows = 2x) | Pairs and trade ids (first 8 chars) | unusedAccepts |
|---|---|---|---|
| 2023 | 2 (4) | 1<->2 3517ce9f (5 players), 2<->6 d980e033 (3) | none |
| 2024 | 5 (10) | 2<->7 3e5fc42e, 6<->11 59cfee90, 2<->11 eb56d72c, 6<->11 25d02d2e, 2<->6 c9f7ee56 | none |
| 2025 | 5 (10) | 1<->2 38bf4825, 4<->7 a75e9a4a, 3<->7 1d3b44a5, 2<->7 0e7d2486, 5<->10 843e2f35 (3 players) | 9c0ea8aa, 0f5fc2ed, 6cbe49d6 |
| 2026 | 2 (4) | 2<->5 42a8c85a (3), 6<->7 a984ea2e (2) | none |

Non-trade counts must be unchanged: 2023 172, 2024 171, 2025 192, 2026 139 minus the old trade row = 138.
`staleTradeIds` for 2026 must be exactly `["369ce151-97b6-4bec-a1cb-32803daf6260"]`; empty for 2023-2025.
`unmatchedMoves` must be empty for all four seasons. Any difference from this table -> STOP and report it.

## Steps
1. Claim the four files. Check: `py tools/agents/coord.py status` shows them under devin.
2. Write tests 1-8. Check: `pnpm vitest run scripts/lib/sync-helpers.test.ts` -> new tests FAIL (record which).
3. Implement `buildTradeRows` + the `buildTransactionRows` change. Check: same command -> all pass.
4. Wire `sync-espn.mjs`. Check: `node --env-file=.env.local scripts/sync-espn.mjs --dry-run` ends with
   `Sync success` and the transactions log line shows the unmatched/unused counts.
5. Update `backfill-transactions.mjs`. Check: the 4 `--out` runs above match the table.
6. Gate (below). Release claims, send Claude an UPDATE listing files changed, the 4 `--out` summary
   lines and the test names.

## Verification gate
`pnpm typecheck && pnpm lint && pnpm test && pnpm build`
`grep -rn "TRADE_UPHOLD\|tradeRootId\|TRADE_RANK" scripts AGENTS.md .devin/rules` -> only intended hits
(comments explaining that UPHOLD is a vote are fine).

## STOP and ask (send Claude a QUESTION, do not guess) if
- Any live-check number differs from the table.
- You think a trade with 3 teams exists (the design is two-team only).
- Anything would write to the DB (no run without `--out` and `--dry-run`).
- You need to touch a file outside the Edit list.

## Done when
Tests 1-8 pass and failed before; gate green; the 4 `--out` files match the table; UPDATE sent; claims
released; **nothing committed, nothing written to the database.** Claude verifies with a subagent,
then the owner approves the trade list, then Claude runs the writes.
