// One-off: rebuild one season's transactions from ESPN.
//
// The weekly sync (sync-espn.mjs) only writes the single unlocked season.
// Seasons 2023-2025 are locked, and their transactions were wiped by the old
// season-wide delete (audit F-02). The owner approved restoring them
// (Q2, 2026-12-08; "you can do all of this", 2026-12-09).
//
// This script touches ONLY the transactions table, for ONE season, by upsert
// on (season_id, external_id). The only delete it may run is under
// --replace-trades: exactly this season's stored trade rows whose external_id
// the new build no longer produces (R-02). It never touches matchups, lineups,
// stat lines, scores or anything else of a locked season.
//
//   node --env-file=.env.local scripts/backfill-transactions.mjs --year 2025 --out planned.json   (no writes)
//   node --env-file=.env.local scripts/backfill-transactions.mjs --year 2025                      (writes)
//   add --skip-trades to leave trade rows out
//   add --replace-trades to delete stored trade rows the new build no longer
//   produces (the planned delete list is printed first in --out mode)

import { createClient } from "@supabase/supabase-js";
import { writeFile } from "node:fs/promises";
import {
  assertNotShrinking,
  buildTradeRows,
  buildTransactionRows,
  championshipWeek,
  dryRunFetch,
} from "./lib/sync-helpers.mjs";

const LEAGUE_ID = process.env.ESPN_LEAGUE_ID;
const SWID = process.env.ESPN_SWID;
const S2 = process.env.ESPN_S2;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BASE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";

const yearIdx = process.argv.indexOf("--year");
const YEAR = yearIdx >= 0 ? Number(process.argv[yearIdx + 1]) : NaN;
const outIdx = process.argv.indexOf("--out");
const OUT_FILE = outIdx >= 0 ? process.argv[outIdx + 1] : null;
const SKIP_TRADES = process.argv.includes("--skip-trades");
// Trade rows are derived from roster diffs (P2b), so the ids of the old
// UPHOLD-vote-derived rows can differ; this flag allows deleting exactly
// those stale ids. Without it, nothing is ever deleted.
const REPLACE_TRADES = process.argv.includes("--replace-trades");

if (!Number.isInteger(YEAR)) {
  console.error("--year <season> is required.");
  process.exit(1);
}
if (outIdx >= 0 && (!OUT_FILE || OUT_FILE.startsWith("--"))) {
  console.error("--out requires a file path.");
  process.exit(1);
}
if (SKIP_TRADES && REPLACE_TRADES) {
  console.error(
    "--skip-trades and --replace-trades cannot be combined: with trades skipped, every stored trade row for the season would count as stale and be deleted.",
  );
  process.exit(1);
}
for (const [name, value] of Object.entries({ LEAGUE_ID, SWID, S2, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) {
  if (!value) {
    console.error(`Missing env var for ${name}.`);
    process.exit(1);
  }
}

const NO_WRITE = OUT_FILE !== null;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { fetch: NO_WRITE ? dryRunFetch(SUPABASE_URL, fetch) : fetch },
});

async function espnFetch(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, { headers: { Cookie: `SWID=${SWID}; espn_s2=${S2}` } });
    if (res.ok) return res.json();
    if (![502, 503, 504].includes(res.status) || attempt === 4) {
      throw new Error(`ESPN ${YEAR}: ${res.status} ${res.statusText} (${url})`);
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
  }
  throw new Error("unreachable");
}

function espnWeek(week, view) {
  return espnFetch(
    `${BASE_URL}/seasons/${YEAR}/segments/0/leagues/${LEAGUE_ID}?scoringPeriodId=${week}&view=${view}`,
  );
}

// No scoringPeriodId: ESPN answers with the latest period — the trailing
// "week: null" roster snapshot buildTradeRows diffs against week lastWeek.
function espnLatest(view) {
  return espnFetch(`${BASE_URL}/seasons/${YEAR}/segments/0/leagues/${LEAGUE_ID}?view=${view}`);
}

async function main() {
  const { data: season, error: seasonErr } = await supabase
    .from("seasons")
    .select("id, year, regular_weeks, playoff_teams, playoff_matchup_period_length")
    .eq("year", YEAR)
    .single();
  if (seasonErr) throw seasonErr;

  const lastWeek = championshipWeek({
    regularWeeks: season.regular_weeks,
    playoffTeams: season.playoff_teams,
    periodLength: season.playoff_matchup_period_length ?? 1,
  });
  const weeks = Array.from({ length: lastWeek }, (_, i) => i + 1);

  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("id, espn_team_id")
    .eq("season_id", season.id);
  if (teamsErr) throw teamsErr;
  const teamIdByExternal = new Map(teams.map((t) => [String(t.espn_team_id), t.id]));

  const payloads = [];
  for (const week of weeks) payloads.push(await espnWeek(week, "mTransactions2"));
  const built = buildTransactionRows(...payloads);

  // Trade rows come from week-over-week roster diffs (P2b): weeks 1..lastWeek
  // plus the latest roster as the trailing null-week snapshot.
  let trades = { rows: [], unmatchedMoves: [], unusedAccepts: [] };
  if (!SKIP_TRADES) {
    const snapshots = [];
    for (const week of weeks) {
      snapshots.push({ week, payload: await espnWeek(week, "mRoster") });
    }
    snapshots.push({ week: null, payload: await espnLatest("mRoster") });
    trades = buildTradeRows(snapshots, ...payloads);
  }

  const rows = [...built, ...trades.rows]
    .filter((r) => !(SKIP_TRADES && r.type === "trade"))
    .map((r) => {
    const teamId = r.teamExternalId != null ? teamIdByExternal.get(r.teamExternalId) : undefined;
    if (r.teamExternalId != null && teamId === undefined) {
      throw new Error(`Unmatched ESPN team id ${r.teamExternalId} in ${YEAR} week ${r.week}`);
    }
    return {
      season_id: season.id,
      external_id: r.externalId,
      week: r.week,
      type: r.type,
      team_id: teamId ?? null,
      counterparty_team_id:
        r.type === "trade" && r.counterpartyExternalId != null
          ? (teamIdByExternal.get(r.counterpartyExternalId) ?? null)
          : null,
      faab_spent: r.faabSpent,
      occurred_at: r.occurredAt,
      details: r.details,
    };
  });

  const { count: existing, error: countErr } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("season_id", season.id);
  if (countErr) throw countErr;
  assertNotShrinking(existing ?? 0, rows.length, { label: `transactions ${YEAR}` });

  // Stored trade ids this build no longer produces. Read even in --out
  // mode so the planned delete list is visible before it can run.
  const { data: existingTrades, error: existingTradesErr } = await supabase
    .from("transactions")
    .select("external_id")
    .eq("season_id", season.id)
    .eq("type", "trade");
  if (existingTradesErr) throw existingTradesErr;
  const newIds = new Set(rows.map((r) => r.external_id));
  const staleTradeIds = (existingTrades ?? [])
    .map((r) => r.external_id)
    .filter((id) => !newIds.has(id))
    .sort();

  const byType = {};
  for (const r of rows) byType[r.type] = (byType[r.type] ?? 0) + 1;
  const summary = `${rows.length} transactions for ${YEAR} (weeks 1-${lastWeek}; ${JSON.stringify(byType)}; ${existing ?? 0} existed; ${staleTradeIds.length} stale trade ids)`;

  const seenTrades = new Set();
  for (const r of trades.rows) {
    const tradeId = String(r.details.trade_id);
    if (seenTrades.has(tradeId)) continue;
    seenTrades.add(tradeId);
    console.log(
      `trade ${tradeId} wk${r.week}: ${r.teamExternalId} <-> ${r.counterpartyExternalId} (${(r.details.items ?? []).length} players)`,
    );
  }

  if (NO_WRITE) {
    const sorted = [...rows].sort((a, b) => a.external_id.localeCompare(b.external_id));
    await writeFile(
      OUT_FILE,
      JSON.stringify(
        {
          rows: sorted,
          staleTradeIds,
          unmatchedMoves: trades.unmatchedMoves,
          unusedAccepts: trades.unusedAccepts,
        },
        null,
        2,
      ),
    );
    console.log(`[out] would write ${summary} -> ${OUT_FILE}`);
    return;
  }
  if (REPLACE_TRADES && staleTradeIds.length > 0) {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("season_id", season.id)
      .eq("type", "trade")
      .in("external_id", staleTradeIds);
    if (error) throw error;
    console.log(`Deleted ${staleTradeIds.length} stale trade row(s) for ${YEAR}`);
  }
  if (rows.length > 0) {
    const { error } = await supabase.from("transactions").upsert(rows, { onConflict: "season_id,external_id" });
    if (error) throw error;
  }
  console.log(`Wrote ${summary}`);
}

main().catch((err) => {
  console.error("Backfill failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
