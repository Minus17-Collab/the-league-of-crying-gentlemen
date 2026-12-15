// Weekly ESPN sync job.
//
// This is the live ESPN ingestion job. It ingests:
//   - teams (per season, resolved to franchises by ESPN owner GUID)
//   - matchups (current week + the two prior weeks, to absorb stat corrections)
//   - rosters and player identity for each target week
//   - draft picks, stat lines, and transactions
//   - one sync_runs row describing how the run went
//
// It also archives the raw ESPN JSON payloads (member identity stripped —
// the repo is public) to data/espn-raw/{year}/ for debugging and replay.
// It is idempotent: matchups, lineups and stat lines are replaced per
// (season, week) inside a single Postgres transaction via
// sync_replace_week / sync_replace_stat_lines, and transactions and
// draft_picks upsert on natural keys (season must not be locked). A
// shrink guard aborts any replace that would lose >20% of existing rows.
//
// Season lock (P4a, owner decision Q4): a season whose lock_pending_at
// is set is awaiting the owner's lock approval, so the sync treats it
// as read-only — it skips every write step and exits 0 rather than
// mutating data that is about to be frozen.
//
// Next season not renewed yet (P4c): lock-season --confirm creates the
// year+1 seasons row at lock time, but ESPN only stands up that league
// when the commissioner renews it — typically months later. For a season
// with no teams rows in the DB yet, when ESPN has no league for it (404
// on both endpoints, or leagueHistory answers []) or the league is not
// active / has no schedule, the run is a quiet no-op: it logs "ESPN has
// no <year> league yet — nothing to sync", writes SYNC_STATUS=idle to
// $GITHUB_ENV (sync.yml then skips the rebuild and the success Discord
// notice), and exits 0. The same answers for a season that already has
// teams are an outage, not an unrenewed league — they and every other
// ESPN failure stay fatal (see classifyLeaguePresence).
//
// Run with:
//   node --env-file=.env.local scripts/sync-espn.mjs
//   node --env-file=.env.local scripts/sync-espn.mjs --dry-run   (reads only)
//   node --env-file=.env.local scripts/sync-espn.mjs --out planned.json
//       (no DB writes; writes the planned row sets as JSON — diff two
//       runs for the idempotency check)
//   node --env-file=.env.local scripts/sync-espn.mjs --backfill-transactions
//       (one-time: fetch mTransactions2 for weeks 1..currentWeek instead
//       of just the target weeks)

import { createClient } from "@supabase/supabase-js";
import { appendFile, writeFile, mkdir } from "node:fs/promises";
import {
  assertNotShrinking,
  buildPlayerLinkTuples,
  buildRunMessage,
  buildTradeRows,
  buildTransactionRows,
  championshipWeek,
  classifyLeaguePresence,
  classifyPlayoff,
  dryRunFetch,
  flagChampionship,
  getTeams,
  pickSyncSeason,
  requireTeamId,
  runStatus,
  runStep,
  sanitizeEspnPayload,
  statRowsForWeek,
} from "./lib/sync-helpers.mjs";
// Plan P3: the lineup-points fill is shared with scripts/fill-lineup-points.ts
// through scripts/lib/lineup-points.ts (one implementation — R-03). .mjs -> .ts
// imports are fine on Node >= 22.18, the same built-in type stripping
// check-integrity.ts already relies on.
import { runLineupPointsFill, starterSumMismatch } from "./lib/lineup-points.ts";

const LEAGUE_ID = process.env.ESPN_LEAGUE_ID ?? "771894515";
const ARCHIVE_DIR = "data/espn-raw";
const SWID = process.env.ESPN_SWID;
const S2 = process.env.ESPN_S2;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// --dry-run runs every fetch and transform and logs the counts, but writes
// nothing: each write site below is skipped, and the Supabase client's
// fetch rejects any non-GET/HEAD request so a missed write path throws
// instead of writing.
const DRY_RUN = process.argv.includes("--dry-run");

// --out <file> plans every row set and writes it as JSON, with the same
// no-write guarantee as --dry-run. Two --out runs diffed clean are the
// idempotency check (P2 correction 3).
const outFlagIndex = process.argv.indexOf("--out");
const OUT_FILE = outFlagIndex >= 0 ? process.argv[outFlagIndex + 1] : null;
if (outFlagIndex >= 0 && (!OUT_FILE || OUT_FILE.startsWith("--"))) {
  console.error("--out requires a file path.");
  process.exit(1);
}
const NO_WRITE = DRY_RUN || OUT_FILE !== null;
const MODE = DRY_RUN ? "[dry-run]" : OUT_FILE ? "[out]" : null;

// --backfill-transactions fetches mTransactions2 for every week
// 1..currentWeek instead of only the target weeks. One-time owner run
// (P2 owner decision); the (season_id, external_id) upsert makes it
// safe to re-run.
const BACKFILL_TRANSACTIONS = process.argv.includes("--backfill-transactions");
// --backfill-stats re-fetches stat lines (and refills lineup points) for
// every week so far, one replace-week call per week (plan P3: the old
// sync missed late games, so weeks 1-11 lack stats for some starters).
const BACKFILL_STATS = process.argv.includes("--backfill-stats");

// Row sets collected for --out. Keyed by table; serialized with sorted
// keys/rows so two runs byte-diff cleanly.
const plannedWrites = {
  teams: [],
  matchups: [],
  lineup_entries: [],
  stat_lines: [],
  draft_picks: [],
  transactions: [],
  team_records: [],
  lineup_points: [],
};

function recordPlanned(table, rows) {
  if (OUT_FILE) plannedWrites[table].push(...rows);
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sortDeep(v)]),
    );
  }
  return value;
}

async function writePlanned(file) {
  const sorted = {};
  for (const [table, rows] of Object.entries(plannedWrites)) {
    sorted[table] = rows
      .map((r) => sortDeep(r))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  await writeFile(file, JSON.stringify(sorted, null, 2));
}

// Both ESPN and Supabase occasionally return a bare gateway timeout (502/503/504)
// under load. Neither is a code bug, but a single blip shouldn't fail the whole
// run -- retry a few times with backoff before giving up.
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const MAX_FETCH_ATTEMPTS = 4;

async function fetchWithRetry(url, options) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(url, options);
      if (!RETRYABLE_STATUSES.has(res.status) || attempt === MAX_FETCH_ATTEMPTS) {
        return res;
      }
      lastErr = new Error(`Retryable status ${res.status} ${res.statusText}`);
    } catch (err) {
      lastErr = err;
      if (attempt === MAX_FETCH_ATTEMPTS) throw err;
    }
    const delayMs = 500 * 2 ** (attempt - 1);
    console.warn(`Fetch attempt ${attempt} for ${url} failed (${lastErr.message}), retrying in ${delayMs}ms.`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw lastErr;
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: {
    fetch: NO_WRITE && SUPABASE_URL ? dryRunFetch(SUPABASE_URL, fetchWithRetry) : fetchWithRetry,
  },
});

const BASE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";

const ESPN_POSITION_MAP = {
  1: "QB",
  2: "RB",
  3: "WR",
  4: "TE",
  5: "K",
  16: "DST",
};

const ESPN_LINEUP_SLOT_MAP = {
  0: "QB",
  2: "RB",
  4: "WR",
  6: "TE",
  23: "FLEX",
  17: "K",
  16: "DST",
  20: "BE",
  21: "IR",
};

const ESPN_STAT_ID_TO_KEY = {
  3: "pass_yd",
  4: "pass_td",
  15: "pass_td_40_plus",
  16: "pass_td_50_plus",
  17: "pass_yd_300_399",
  18: "pass_yd_400_plus",
  19: "pass_2pt",
  20: "pass_int",
  64: "pass_sacked",
  24: "rush_yd",
  25: "rush_td",
  26: "rush_2pt",
  35: "rush_td_40_plus",
  36: "rush_td_50_plus",
  37: "rush_yd_100_199",
  38: "rush_yd_200_plus",
  42: "rec_yd",
  43: "rec_td",
  44: "rec_2pt",
  45: "rec_td_40_plus",
  46: "rec_td_50_plus",
  53: "rec",
  56: "rec_yd_100_199",
  57: "rec_yd_200_plus",
  58: "rec_target",
  63: "fum_rec_td",
  72: "fum_lost",
  77: "fg_40_49",
  80: "fg_0_39",
  83: "fg_made",
  85: "fg_miss",
  86: "xp_made",
  88: "xp_missed",
  198: "fg_50_59",
  201: "fg_60_plus",
  214: "fg_made_yards",
  89: "def_pa_0",
  90: "def_pa_1_6",
  91: "def_pa_7_13",
  92: "def_pa_14_17",
  123: "def_pa_28_34",
  124: "def_pa_35_45",
  125: "def_pa_46_plus",
  128: "def_yds_lt100",
  129: "def_yds_100_199",
  130: "def_yds_200_299",
  132: "def_yds_350_399",
  133: "def_yds_400_449",
  134: "def_yds_450_499",
  135: "def_yds_500_549",
  136: "def_yds_550_plus",
  93: "def_blk_kick_td",
  95: "def_int",
  96: "def_fum_rec",
  97: "def_blk_kick",
  98: "def_safety",
  99: "def_sack",
  101: "def_kr_td",
  102: "def_pr_td",
  103: "def_int_td",
  104: "def_fum_ret_td",
  109: "def_tackles",
  114: "def_kr_yd",
  115: "def_pr_yd",
  206: "def_2pt_ret",
  209: "def_1pt_safety",
};

function mapStatKey(id) {
  return ESPN_STAT_ID_TO_KEY[id] ?? null;
}

async function archive(year, name, data) {
  if (NO_WRITE) return;
  const dir = `${ARCHIVE_DIR}/${year}`;
  await mkdir(dir, { recursive: true });
  const file = `${dir}/${new Date().toISOString().replace(/[:.]/g, "-")}-${name}.json`;
  await writeFile(file, JSON.stringify(sanitizeEspnPayload(data), null, 2));
}

function headers() {
  const h = {};
  if (SWID && S2) {
    h.Cookie = `SWID=${SWID}; espn_s2=${S2}`;
  }
  return h;
}

// Fetch the league payload for `year`: the current-season endpoint first,
// the leagueHistory endpoint on any non-OK reply. Returns the final
// Response raw — espn() throws on !ok, while the P4c no-league check in
// main() treats 404 as "ESPN hasn't created the season's league yet".
async function fetchEspnLeague(year, views, preferHistorical = false) {
  const viewParams = views.map((v) => `view=${v}`).join("&");
  const current = `${BASE_URL}/seasons/${year}/segments/0/leagues/${LEAGUE_ID}?${viewParams}`;
  const historical = `${BASE_URL}/leagueHistory/${LEAGUE_ID}?seasonId=${year}&${viewParams}`;
  const first = preferHistorical ? historical : current;
  const second = preferHistorical ? current : historical;

  let res = await fetchWithRetry(first, { headers: headers() });
  if (!res.ok) {
    res = await fetchWithRetry(second, { headers: headers() });
  }
  return res;
}

async function espn(year, views, preferHistorical = false) {
  const res = await fetchEspnLeague(year, views, preferHistorical);
  if (!res.ok) {
    throw new Error(`ESPN fetch failed: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

// The P4c quiet no-op: log the plan's exact line, tell sync.yml via
// SYNC_STATUS=idle to skip the rebuild and the success Discord notice,
// and write no sync_runs row — matching the lock-pending early return,
// which also logs nothing to sync_runs for a run that did nothing.
async function idleNoLeague(year, detail) {
  console.log(`ESPN has no ${year} league yet — nothing to sync (${detail}).`);
  if (!NO_WRITE && process.env.GITHUB_ENV) {
    await appendFile(process.env.GITHUB_ENV, "SYNC_STATUS=idle\n");
  }
}

function unwrapHistory(raw) {
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

function getMatchups(league, champWeek, regularWeeks) {
  const tagged = (league.schedule ?? [])
    .filter((m) => m.home?.teamId !== undefined && m.away?.teamId !== undefined)
    .map((m) => ({
      week: m.matchupPeriodId,
      homeExternalTeamId: String(m.home.teamId),
      awayExternalTeamId: String(m.away.teamId),
      homeScore: m.home.totalPoints ?? null,
      awayScore: m.away.totalPoints ?? null,
      playoffTierType: m.playoffTierType,
      isFinal: m.winner !== undefined && m.winner !== "UNDECIDED",
    }));

  const { matchups, untaggedWeeks } = classifyPlayoff(tagged, { regularWeeks });
  return { matchups: flagChampionship(matchups, champWeek), untaggedWeeks };
}

function fmtIso() {
  return new Date().toISOString();
}

function logWrite(message) {
  console.log(`${MODE ? `${MODE} skipped write:` : "Wrote"} ${message}`);
}

async function espnForWeek(year, week, view) {
  const url = `${BASE_URL}/seasons/${year}/segments/0/leagues/${LEAGUE_ID}?scoringPeriodId=${week}&view=${view}`;
  const res = await fetchWithRetry(url, { headers: headers() });
  if (!res.ok) throw new Error(`ESPN fetch failed: ${res.status} ${res.statusText}`);
  return res.json();
}

// Same view without a scoringPeriodId: ESPN answers with the latest
// period, which is the trailing "week: null" snapshot buildTradeRows
// diffs against the last numbered week.
async function espnLatest(year, view) {
  const url = `${BASE_URL}/seasons/${year}/segments/0/leagues/${LEAGUE_ID}?view=${view}`;
  const res = await fetchWithRetry(url, { headers: headers() });
  if (!res.ok) throw new Error(`ESPN fetch failed: ${res.status} ${res.statusText}`);
  return res.json();
}

function mapPosition(id) {
  return ESPN_POSITION_MAP[id] ?? "UNKNOWN";
}

function mapSlot(id) {
  return ESPN_LINEUP_SLOT_MAP[id] ?? null;
}

function pointsFromEntry(entry, week) {
  const stats = entry.playerPoolEntry?.player?.stats;
  if (!Array.isArray(stats)) return null;
  const actual = stats.find((s) => s.scoringPeriodId === week && s.statSourceId === 0);
  return actual?.appliedTotal ?? null;
}

async function syncRosters(seasonId, year, weeks, teamIdByExternal) {
  const seasonTeamIds = [...teamIdByExternal.values()];
  let totalEntries = 0;

  for (const week of weeks) {
    const league = await espnForWeek(year, week, "mRoster");
    await archive(year, `rosters-week-${week}`, league);

    const teamRosters = (league.teams ?? []).map((t) => ({
      externalTeamId: String(t.id),
      entries: (t.roster?.entries ?? []).map((e) => ({
        playerId: String(e.playerId),
        slotId: e.lineupSlotId,
        fullName: e.playerPoolEntry?.player?.fullName ?? `Player ${e.playerId}`,
        positionId: e.playerPoolEntry?.player?.defaultPositionId,
        proTeamId: e.playerPoolEntry?.player?.proTeamId ?? null,
      })),
    }));

    const playerByExternal = new Map();
    const allPlayerIds = [...new Set(teamRosters.flatMap((t) => t.entries.map((e) => e.playerId)))];

    if (allPlayerIds.length > 0) {
      const { data: existingIds, error: idErr } = await supabase
        .from("player_external_ids")
        .select("player_id, external_id")
        .eq("provider", "espn")
        .in("external_id", allPlayerIds);
      if (idErr) throw idErr;

      const missingIds = allPlayerIds.filter((id) => !existingIds?.some((r) => r.external_id === id));
      const { data: existingPlayers, error: playerErr } = await supabase
        .from("players")
        .select("id, full_name, position, nfl_team")
        .in("id", (existingIds ?? []).map((r) => r.player_id));
      if (playerErr) throw playerErr;

      for (const p of existingPlayers ?? []) {
        const ext = existingIds?.find((r) => r.player_id === p.id);
        if (ext) playerByExternal.set(ext.external_id, p.id);
      }

      // Player UUIDs are generated inside the tuples so players <->
      // player_external_ids pair explicitly, never by insert-return
      // ordering (F-10).
      const tuples = buildPlayerLinkTuples(
        missingIds,
        teamRosters.flatMap((t) => t.entries).map((e) => ({
          playerId: e.playerId,
          fullName: e.fullName,
          position: mapPosition(e.positionId),
          nflTeam: e.proTeamId != null ? String(e.proTeamId) : null,
        })),
      );

      if (tuples.length > 0) {
        if (!NO_WRITE) {
          const { error: insertErr } = await supabase
            .from("players")
            .insert(tuples.map((t) => t.row));
          if (insertErr) throw insertErr;

          const { error: extInsertErr } = await supabase
            .from("player_external_ids")
            .insert(
              tuples.map((t) => ({
                player_id: t.id,
                provider: "espn",
                external_id: t.externalId,
              })),
            );
          if (extInsertErr) throw extInsertErr;
        }

        for (const t of tuples) {
          playerByExternal.set(t.externalId, t.id);
        }
      }

      for (const r of existingIds ?? []) {
        playerByExternal.set(r.external_id, r.player_id);
      }
    }

    const lineupInserts = [];
    for (const t of teamRosters) {
      const teamId = teamIdByExternal.get(t.externalTeamId);
      if (!teamId) continue;
      for (const e of t.entries) {
        const playerId = playerByExternal.get(e.playerId);
        if (!playerId) {
          console.warn(`Could not resolve player ${e.playerId} for team ${t.externalTeamId} week ${week}`);
          continue;
        }
        const slotCode = mapSlot(e.slotId);
        if (!slotCode) {
          console.warn(`Unknown lineup slot ${e.slotId} for player ${e.playerId}`);
          continue;
        }
        lineupInserts.push({
          team_id: teamId,
          week,
          player_id: playerId,
          slot_code: slotCode,
          is_starter: slotCode !== "BE" && slotCode !== "IR",
          points: pointsFromEntry(e, week),
        });
      }
    }

    // Replace this week's lineup entries atomically (delete + insert in
    // one transaction via sync_replace_week), but only if the new set
    // isn't suspiciously smaller than what's stored (M-06).
    const { count: existingLineups, error: lineupCountErr } = await supabase
      .from("lineup_entries")
      .select("id", { count: "exact", head: true })
      .in("team_id", seasonTeamIds)
      .eq("week", week);
    if (lineupCountErr) throw lineupCountErr;
    assertNotShrinking(existingLineups ?? 0, lineupInserts.length, {
      label: `lineup_entries week ${week}`,
    });

    recordPlanned("lineup_entries", lineupInserts);
    if (!NO_WRITE) {
      const { error: rpcErr } = await supabase.rpc("sync_replace_week", {
        p_season: seasonId,
        p_week: week,
        p_lineups: lineupInserts,
      });
      if (rpcErr) throw rpcErr;
    }

    totalEntries += lineupInserts.length;
    logWrite(`${lineupInserts.length} lineup entries for week ${week}`);
  }
  return totalEntries;
}

async function syncStatLines(seasonId, year, weeks) {
  let totalRows = 0;

  // mBoxscore only serves the requested scoringPeriodId, so fetch it per
  // week — a single fetch means prior weeks' stat corrections never
  // arrive (F-04).
  for (const week of weeks) {
    const league = await espnForWeek(year, week, "mBoxscore");
    await archive(year, `boxscore-week-${week}`, league);

    const weekRows = statRowsForWeek(league, week);

    const statRows = [];
    if (weekRows.length > 0) {
      const { data: existingIds, error: idErr } = await supabase
        .from("player_external_ids")
        .select("player_id, external_id")
        .eq("provider", "espn")
        .in("external_id", [...new Set(weekRows.map((r) => r.externalId))]);
      if (idErr) throw idErr;
      const playerByExternal = new Map(
        (existingIds ?? []).map((r) => [r.external_id, r.player_id]),
      );

      const seenKeys = new Set();
      for (const row of weekRows) {
        const playerId = playerByExternal.get(row.externalId);
        if (!playerId) {
          console.warn(`No player_id for ESPN id ${row.externalId} during stat line sync.`);
          continue;
        }
        for (const [statIdRaw, value] of Object.entries(row.stats)) {
          const statKey = mapStatKey(Number(statIdRaw));
          if (!statKey) continue;
          // The unique (player_id, year, week, stat_key) constraint makes
          // a duplicate inside one RPC insert a hard failure — drop it here.
          const key = `${playerId}|${statKey}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          statRows.push({
            player_id: playerId,
            year,
            week,
            stat_key: statKey,
            value,
            source: "espn",
          });
        }
      }
    }

    // Replace this (year, week, 'espn') set atomically so stale stat keys
    // disappear — but never when the new set shrinks suspiciously (M-06).
    // The guard runs even when statRows is empty, so a broken 200-empty
    // ESPN response fails loudly instead of silently keeping stale rows.
    const { count: existingStats, error: statCountErr } = await supabase
      .from("stat_lines")
      .select("id", { count: "exact", head: true })
      .eq("year", year)
      .eq("week", week)
      .eq("source", "espn");
    if (statCountErr) throw statCountErr;
    assertNotShrinking(existingStats ?? 0, statRows.length, {
      label: `stat_lines ${year} week ${week}`,
    });

    recordPlanned("stat_lines", statRows);
    if (!NO_WRITE && statRows.length > 0) {
      const { error: rpcErr } = await supabase.rpc("sync_replace_stat_lines", {
        p_year: year,
        p_week: week,
        p_rows: statRows,
      });
      if (rpcErr) throw rpcErr;
    }

    if (statRows.length === 0) {
      console.log(`No actual stat lines available for week ${week} yet.`);
      continue;
    }
    totalRows += statRows.length;
    logWrite(`${statRows.length} stat lines for week ${week}`);
  }
  return totalRows;
}

// Recompute lineup_entries.points for the weeks just synced (plan P3,
// finding F-03) — same fill logic as scripts/fill-lineup-points.ts. Points
// come from stat_lines + the season's scoring_rules via computePoints;
// ESPN's appliedTotal is only a cross-check. In write mode a STOP
// condition (starter-sum mismatch > 0.01, UNKNOWN position) throws, so
// this step reports failed in sync_runs like the other partial-failure
// steps; a starter with no stat lines scores 0 and is only logged
// (owner decision 2026-12-10).
async function fillLineupPoints(season, weeks) {
  const result = await runLineupPointsFill({
    supabase,
    season,
    weeks,
    fetchBoxscore: (week) => espnForWeek(season.year, week, "mBoxscore"),
    write: !NO_WRITE,
  });
  recordPlanned("lineup_points", result.rows);
  if (NO_WRITE) {
    for (const s of result.starterSums) {
      if (starterSumMismatch(s.ours, s.matchup_score)) {
        console.warn(`${MODE} week ${s.week} team ${s.team_espn_id ?? s.team_id}: starter sum ${s.ours} vs matchup score ${s.matchup_score} would STOP a write run`);
      }
    }
    for (const z of result.zeroStatStarters) {
      console.warn(`${MODE} week ${z.week}: starter ${z.player_name ?? z.player_id} has no stat lines; scores 0 on a write run`);
    }
    for (const p of result.unknownPositions) {
      console.warn(`${MODE} player ${p.player_name ?? p.player_id} has UNKNOWN/missing position, would STOP a write run`);
    }
  }
  return NO_WRITE ? result.rows.length : result.rowsWritten;
}

async function syncDraftPicks(seasonId, year, teamIdByExternal) {
  const league = await espn(year, ["mDraftDetail"], false);
  await archive(year, "draft-detail", league);

  const picks = (league.draftDetail?.picks ?? []).filter((p) => p.playerId > 0);
  if (picks.length === 0) {
    console.log(`No draft picks found for ${year}.`);
    return 0;
  }

  const externalPlayerIds = [...new Set(picks.map((p) => String(p.playerId)))];
  const { data: existingIds, error: idErr } = await supabase
    .from("player_external_ids")
    .select("player_id, external_id")
    .eq("provider", "espn")
    .in("external_id", externalPlayerIds);
  if (idErr) throw idErr;
  const playerByExternal = new Map((existingIds ?? []).map((r) => [r.external_id, r.player_id]));

  const missingIds = externalPlayerIds.filter((p) => !playerByExternal.has(p));
  if (missingIds.length > 0) {
    // No roster entries to describe these players: keep the "Unknown"
    // placeholder name the draft pages expect. UUIDs are generated
    // inside the tuples so players <-> player_external_ids pair
    // explicitly (F-10).
    const tuples = buildPlayerLinkTuples(missingIds, []).map((t) => ({
      ...t,
      row: { ...t.row, full_name: "Unknown" },
    }));
    if (!NO_WRITE) {
      const { error: insertErr } = await supabase
        .from("players")
        .insert(tuples.map((t) => t.row));
      if (insertErr) throw insertErr;
      const { error: extInsertErr } = await supabase.from("player_external_ids").insert(
        tuples.map((t) => ({
          player_id: t.id,
          provider: "espn",
          external_id: t.externalId,
        })),
      );
      if (extInsertErr) throw extInsertErr;
    }
    for (const t of tuples) {
      playerByExternal.set(t.externalId, t.id);
    }
    console.warn(
      `${NO_WRITE ? `${MODE} would create` : "Created"} ${missingIds.length} placeholder players for drafted players not on current rosters.`,
    );
  }

  const inserts = picks.map((p) => ({
    season_id: seasonId,
    round: p.roundId,
    pick_in_round: p.roundPickNumber,
    overall_pick: p.overallPickNumber,
    team_id: teamIdByExternal.get(String(p.teamId)) ?? null,
    player_id: playerByExternal.get(String(p.playerId)) ?? null,
    keeper: p.keeper ?? false,
    auction_cost: p.bidAmount && p.bidAmount > 0 ? p.bidAmount : null,
  }));

  // Upsert on the (season_id, overall_pick) natural key (M-07) — no
  // season-wide delete.
  recordPlanned("draft_picks", inserts);
  if (!NO_WRITE) {
    const { error: upsertErr } = await supabase
      .from("draft_picks")
      .upsert(inserts, { onConflict: "season_id,overall_pick" });
    if (upsertErr) throw upsertErr;
  }
  logWrite(`${inserts.length} draft picks for ${year}`);
  return inserts.length;
}

// fetchWeeks is the set of scoringPeriodIds fetched this run — the
// target weeks on a normal run, 1..currentWeek under
// --backfill-transactions. Each reply can also carry other periods'
// records; buildTransactionRows dedupes by ESPN id and stamps each row
// with the record's own week. Upsert on (season_id, external_id)
// replaces the old season-wide delete (F-02).
async function syncTransactions(seasonId, year, teamIdByExternal, fetchWeeks) {
  const payloads = [];
  for (const week of fetchWeeks) {
    const league = await espnForWeek(year, week, "mTransactions2");
    await archive(year, `transactions-week-${week}`, league);
    payloads.push(league);
  }

  // Trade rows come from roster diffs (P2b): the snapshot range starts one
  // week before the earliest fetched week so a trade landing exactly on it
  // still shows up as a move. The trailing null-week snapshot is ESPN's
  // latest roster, which catches moves into the upcoming week.
  const rosterWeeks = [];
  for (let w = Math.max(1, Math.min(...fetchWeeks) - 1); w <= Math.max(...fetchWeeks); w++) {
    rosterWeeks.push(w);
  }
  const snapshots = [];
  for (const week of rosterWeeks) {
    const league = await espnForWeek(year, week, "mRoster");
    await archive(year, `transactions-rosters-week-${week}`, league);
    snapshots.push({ week, payload: league });
  }
  const latestRoster = await espnLatest(year, "mRoster");
  await archive(year, "transactions-rosters-latest", latestRoster);
  snapshots.push({ week: null, payload: latestRoster });

  const trades = buildTradeRows(snapshots, ...payloads);
  const built = [...buildTransactionRows(...payloads), ...trades.rows];
  const inserts = built.map((r) => ({
    season_id: seasonId,
    external_id: r.externalId,
    week: r.week,
    type: r.type,
    team_id: r.teamExternalId != null ? (teamIdByExternal.get(r.teamExternalId) ?? null) : null,
    counterparty_team_id:
      r.type === "trade" && r.counterpartyExternalId != null
        ? (teamIdByExternal.get(r.counterpartyExternalId) ?? null)
        : null,
    faab_spent: r.faabSpent,
    occurred_at: r.occurredAt,
    details: r.details,
  }));

  // Guard the upsert against a broken empty/partial fetch (M-06):
  // compare against the stored count for the fetched weeks only.
  const { count: existingTx, error: txCountErr } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("season_id", seasonId)
    .in("week", fetchWeeks);
  if (txCountErr) throw txCountErr;
  const newInScope = inserts.filter((r) => r.week != null && fetchWeeks.includes(r.week)).length;
  assertNotShrinking(existingTx ?? 0, newInScope, {
    label: `transactions ${year} weeks ${fetchWeeks[0]}-${fetchWeeks[fetchWeeks.length - 1]}`,
  });

  recordPlanned("transactions", inserts);
  if (!NO_WRITE && inserts.length > 0) {
    const { error: upsertErr } = await supabase
      .from("transactions")
      .upsert(inserts, { onConflict: "season_id,external_id" });
    if (upsertErr) throw upsertErr;
  }

  logWrite(
    `${inserts.length} transactions for ${year} (fetched weeks ${fetchWeeks.join(", ")}; ` +
      `${trades.unmatchedMoves.length} unmatched roster moves, ${trades.unusedAccepts.length} unused trade accepts)`,
  );
  return inserts.length;
}

async function updateTeamRecords(seasonId) {
  const { data: matchups, error } = await supabase
    .from("matchups")
    .select("home_team_id, away_team_id, home_score, away_score, is_final")
    .eq("season_id", seasonId)
    .eq("is_playoff", false);
  if (error) throw error;

  const stats = new Map();
  function ensure(teamId) {
    if (!stats.has(teamId)) {
      stats.set(teamId, { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 });
    }
    return stats.get(teamId);
  }

  // ESPN reports an in-progress week as `0-0`, not null, until it locks
  // -- without the is_final check, every un-played matchup in the
  // current week reads as a played 0-0 tie for both teams, every sync,
  // until the season ends.
  for (const m of matchups ?? []) {
    if (!m.is_final || m.home_score == null || m.away_score == null) continue;
    const home = ensure(m.home_team_id);
    const away = ensure(m.away_team_id);

    home.pointsFor += m.home_score;
    home.pointsAgainst += m.away_score;
    away.pointsFor += m.away_score;
    away.pointsAgainst += m.home_score;

    if (m.home_score > m.away_score) {
      home.wins += 1;
      away.losses += 1;
    } else if (m.away_score > m.home_score) {
      away.wins += 1;
      home.losses += 1;
    } else {
      home.ties += 1;
      away.ties += 1;
    }
  }

  const updates = [...stats.entries()].map(([id, s]) => ({
    id,
    points_for: s.pointsFor,
    points_against: s.pointsAgainst,
    wins: s.wins,
    losses: s.losses,
    ties: s.ties,
  }));

  recordPlanned("team_records", updates);
  if (!NO_WRITE) {
    for (const u of updates) {
      const { error: updateErr } = await supabase
        .from("teams")
        .update({
          points_for: u.points_for,
          points_against: u.points_against,
          wins: u.wins,
          losses: u.losses,
          ties: u.ties,
        })
        .eq("id", u.id);
      if (updateErr) throw updateErr;
    }
  }

  if (updates.length > 0) {
    logWrite(`team records for ${updates.length} teams`);
  }
}

async function logRun({ status, scope, seasonId, week, message, startedAt }) {
  if (NO_WRITE) {
    console.log(`${MODE} would log sync_runs row: status=${status} message=${message}`);
    return;
  }
  const { error } = await supabase.from("sync_runs").insert({
    provider: "espn",
    scope,
    season_id: seasonId,
    week,
    status,
    message,
    started_at: startedAt,
    finished_at: fmtIso(),
  });
  if (error) {
    console.error(`Failed to write sync_runs row: ${error.message}`);
  }
}

// Fetch, normalize, and write the season's teams plus the target weeks'
// matchups, then refresh team records. Returns the matchup count and the
// external-team-id -> teams.id map that downstream steps need.
async function syncMatchupsAndTeams(seasonId, year, weeks, champWeek, regularWeeks) {
  // mMatchup alone omits schedule[].playoffTierType; mMatchupScore carries it (PO1).
  const league = unwrapHistory(await espn(year, ["mTeam", "mMatchup", "mMatchupScore"], false));
  await archive(year, "team-matchup", league);

  const normalizedTeams = getTeams(league);
  const { matchups: normalizedMatchups, untaggedWeeks } = getMatchups(
    league,
    champWeek,
    regularWeeks,
  );
  // An untagged playoff week is still written — is_playoff true, bracket
  // null — but it means ESPN gave no tier for a week this season needs
  // one for, so main() also marks the run partial via playoff_tiers.
  const untaggedTargetWeeks = untaggedWeeks.filter((w) => weeks.includes(w));
  for (const w of untaggedTargetWeeks) {
    console.warn(`WARN: ESPN gave no playoff tier for week ${w}`);
  }

  // Resolve franchises by ESPN owner GUID. A team with no matching franchise is a hard error.
  const { data: franchises, error: franchisesErr } = await supabase
    .from("franchises")
    .select("id, espn_owner_ids");
  if (franchisesErr) throw franchisesErr;

  const franchiseByOwner = new Map();
  for (const f of franchises ?? []) {
    for (const guid of f.espn_owner_ids) {
      franchiseByOwner.set(guid, f.id);
    }
  }

  const franchiseByTeam = new Map();
  for (const t of normalizedTeams) {
    const matchingGuid = t.owners.find((guid) => franchiseByOwner.has(guid));
    if (!matchingGuid) {
      throw new Error(
        `No franchise found for ESPN owner GUIDs ${JSON.stringify(t.owners)} (team ${t.externalTeamId} "${t.name}"). Add the franchise before syncing.`,
      );
    }
    franchiseByTeam.set(t.externalTeamId, franchiseByOwner.get(matchingGuid));
  }

  // Upsert teams (one per franchise per season).
  const { data: existingTeams, error: existingTeamsErr } = await supabase
    .from("teams")
    .select("id, franchise_id, espn_team_id")
    .eq("season_id", seasonId);
  if (existingTeamsErr) throw existingTeamsErr;

  const teamIdByFranchise = new Map((existingTeams ?? []).map((t) => [t.franchise_id, t.id]));
  const teamInserts = normalizedTeams.map((t) => {
    const franchiseId = franchiseByTeam.get(t.externalTeamId);
    const existingId = teamIdByFranchise.get(franchiseId);
    return {
      ...(existingId ? { id: existingId } : {}),
      season_id: seasonId,
      franchise_id: franchiseId,
      name: t.name,
      abbreviation: t.abbreviation,
      logo_url: t.logoUrl,
      espn_team_id: t.externalTeamId,
      draft_slot: t.draftDayProjectedRank,
    };
  });

  let syncedTeams;
  recordPlanned("teams", teamInserts);
  if (NO_WRITE) {
    // No upsert ran, so the id map comes from the teams already stored.
    syncedTeams = existingTeams ?? [];
  } else {
    const { data: upsertedTeams, error: teamsErr } = await supabase
      .from("teams")
      .upsert(teamInserts, { onConflict: "season_id, franchise_id" })
      .select("id, franchise_id, espn_team_id");
    if (teamsErr) throw teamsErr;
    syncedTeams = upsertedTeams ?? [];
  }

  const teamIdByExternal = new Map(syncedTeams.map((t) => [t.espn_team_id, t.id]));

  const matchupsForTargetWeeks = normalizedMatchups.filter((m) => weeks.includes(m.week));
  // I-L2: an unresolved ESPN team id must throw here — inserting NULL
  // would fail at the DB with a bare not-null error naming nothing.
  const matchupInserts = matchupsForTargetWeeks.map((m) => ({
    season_id: seasonId,
    week: m.week,
    home_team_id: requireTeamId(teamIdByExternal, m.homeExternalTeamId, m.week),
    away_team_id: requireTeamId(teamIdByExternal, m.awayExternalTeamId, m.week),
    home_score: m.homeScore,
    away_score: m.awayScore,
    is_playoff: m.isPlayoff,
    is_championship: m.isChampionship,
    is_final: m.isFinal,
    playoff_bracket: m.playoffBracket,
  }));

  // Replace each week's matchups atomically through sync_replace_week
  // (delete + insert in one transaction), guarded against a suspicious
  // shrink (M-06).
  for (const w of weeks) {
    const weekRows = matchupInserts.filter((m) => m.week === w);
    const { count: existingMatchups, error: matchupCountErr } = await supabase
      .from("matchups")
      .select("id", { count: "exact", head: true })
      .eq("season_id", seasonId)
      .eq("week", w);
    if (matchupCountErr) throw matchupCountErr;
    assertNotShrinking(existingMatchups ?? 0, weekRows.length, {
      label: `matchups week ${w}`,
    });

    recordPlanned("matchups", weekRows);
    if (!NO_WRITE) {
      const { error: rpcErr } = await supabase.rpc("sync_replace_week", {
        p_season: seasonId,
        p_week: w,
        p_matchups: weekRows,
      });
      if (rpcErr) throw rpcErr;
    } else {
      console.log(`${MODE} week ${w}: ${weekRows.length} matchups in payload`);
    }
  }

  await updateTeamRecords(seasonId);
  logWrite(
    `${syncedTeams.length} teams and ${matchupInserts.length} matchups for weeks ${weeks.join(", ")}`,
  );
  return {
    count: matchupInserts.length,
    teamCount: syncedTeams.length,
    teamIdByExternal,
    untaggedWeeks: untaggedTargetWeeks,
  };
}

async function main() {
  const startedAt = fmtIso();
  const steps = [];
  let seasonId = null;
  let currentWeek = null;
  let year = null;

  try {
    // Season and week come from data, never the clock: week 17 is played
    // in January, so the calendar year resolves the wrong season once the
    // year flips (data-write-safety R-01).
    const { data: seasonRows, error: seasonErr } = await supabase
      .from("seasons")
      .select("id, year, is_locked, lock_pending_at, regular_weeks, playoff_teams, playoff_matchup_period_length");
    if (seasonErr) throw seasonErr;
    const season = pickSyncSeason(seasonRows ?? []);
    seasonId = season.id;
    year = season.year;

    // Hand the picked season to sync.yml's post-sync lock check (P4a):
    // the year comes from data, never the clock (R-01), so the workflow
    // reads SYNC_SEASON instead of guessing the calendar year.
    if (process.env.GITHUB_ENV) {
      await appendFile(process.env.GITHUB_ENV, `SYNC_SEASON=${year}\n`);
    }

    // P4a (owner decision Q4): a season whose lock is pending owner
    // approval is read-only to the sync — skip every write step and
    // exit cleanly. Nothing here (including the sync_runs row) is
    // written; the row would only re-run once the owner either confirms
    // the lock (is_locked → pickSyncSeason stops selecting it) or
    // clears lock_pending_at for a correction.
    if (season.lock_pending_at != null) {
      console.log(
        `Season ${year} has lock_pending_at=${season.lock_pending_at} — ` +
          "awaiting owner lock approval; skipping all write steps (read-only run).",
      );
      return;
    }

    // P4c: between --confirm creating the next season's row and the
    // commissioner renewing the league on ESPN (usually months), the
    // league doesn't exist for that year yet — that's a quiet no-op,
    // not a failure. mMatchup rides along so `schedule` is populated on
    // the same fetch.
    // "Not renewed yet" is only plausible for a brand-new season — one
    // with zero teams rows so far. The same 404/missing/inactive answer
    // for a season that already synced teams means the league went away
    // mid-season: a loud failure, not an idle run.
    const { count: seasonTeamCount, error: teamCountErr } = await supabase
      .from("teams")
      .select("id", { count: "exact", head: true })
      .eq("season_id", seasonId);
    if (teamCountErr) throw teamCountErr;

    const leagueRes = await fetchEspnLeague(year, ["mSettings", "mMatchup"], false);
    if (!leagueRes.ok && leagueRes.status !== 404) {
      throw new Error(`ESPN fetch failed: ${leagueRes.status} ${leagueRes.statusText}`);
    }
    const settings = leagueRes.status === 404 ? null : unwrapHistory(await leagueRes.json());

    const presence = classifyLeaguePresence(settings, seasonTeamCount ?? 0);
    if (presence.status === "idle") {
      await idleNoLeague(year, presence.detail);
      return;
    }
    if (presence.status === "fatal") {
      throw new Error(
        `ESPN league for ${year}: ${presence.detail}, but the unlocked DB season already ` +
          `has ${seasonTeamCount ?? 0} teams — treating this as an outage, not an unrenewed league.`,
      );
    }

    if (settings?.seasonId !== year) {
      throw new Error(
        `ESPN mSettings seasonId ${settings?.seasonId} does not match the unlocked DB season ${year}; stopping.`,
      );
    }
    currentWeek = settings.status?.currentMatchupPeriod ?? null;
    if (!currentWeek) {
      throw new Error("Could not determine current matchup period from ESPN settings.");
    }

    const champWeek = championshipWeek({
      regularWeeks: season.regular_weeks,
      playoffTeams: season.playoff_teams,
      periodLength: season.playoff_matchup_period_length,
    });
    console.log(
      `${MODE ? `${MODE} ` : ""}Syncing season ${year}: current week ${currentWeek}, championship week ${champWeek}.`,
    );

    // Re-sync current week plus two prior weeks to absorb stat corrections.
    const weeks = [currentWeek, currentWeek - 1, currentWeek - 2].filter((w) => w >= 1);

    // The matchups step is fatal: no later step may run without it, and a
    // failure exits non-zero so the failure notice fires. A failure in
    // draft/rosters/stats/transactions is only partial: the run still
    // exits 0 so records and the site rebuild run, with SYNC_STATUS set
    // for the workflow's separate partial notice.
    let teamIdByExternal = new Map();
    let teamCount = 0;
    let untaggedWeeks = [];
    const matchupsStep = await runStep("matchups", async () => {
      const result = await syncMatchupsAndTeams(seasonId, year, weeks, champWeek, season.regular_weeks);
      teamIdByExternal = result.teamIdByExternal;
      teamCount = result.teamCount;
      untaggedWeeks = result.untaggedWeeks;
      return result.count;
    });
    steps.push(matchupsStep);
    if (!matchupsStep.ok) {
      await logRun({
        status: "failed",
        scope: "weekly",
        seasonId,
        week: currentWeek,
        message: buildRunMessage(year, currentWeek, steps),
        startedAt,
      });
      console.error(`Matchups step failed: ${matchupsStep.error}`);
      process.exit(1);
    }

    // The matchups step stays ok — untagged weeks were still written —
    // but a playoff week with no ESPN tier makes the run partial so the
    // workflow's partial notice fires (PO1).
    if (untaggedWeeks.length > 0) {
      steps.push({
        step: "playoff_tiers",
        ok: false,
        count: 0,
        error: `ESPN gave no playoff tier for week(s) ${untaggedWeeks.join(", ")}`,
      });
    }

    // --backfill-transactions widens the fetch to every week so far
    // (owner decision Q2); a normal run only refetches the target weeks
    // and relies on the (season_id, external_id) upsert for the rest.
    const transactionWeeks = BACKFILL_TRANSACTIONS
      ? Array.from({ length: currentWeek }, (_, i) => i + 1)
      : weeks;

    const statWeeks = BACKFILL_STATS
      ? Array.from({ length: currentWeek }, (_, i) => i + 1)
      : weeks;

    const remainingSteps = [
      ["draft", () => syncDraftPicks(seasonId, year, teamIdByExternal)],
      ["rosters", () => syncRosters(seasonId, year, weeks, teamIdByExternal)],
      ["stats", () => syncStatLines(seasonId, year, statWeeks)],
      ["lineup_points", () => fillLineupPoints(season, statWeeks)],
      ["transactions", () => syncTransactions(seasonId, year, teamIdByExternal, transactionWeeks)],
    ];
    for (const [step, fn] of remainingSteps) {
      steps.push(await runStep(step, fn));
    }

    const status = runStatus(steps);
    await logRun({
      status,
      scope: "weekly",
      seasonId,
      week: currentWeek,
      message: buildRunMessage(year, currentWeek, steps),
      startedAt,
    });

    if (!NO_WRITE && status === "partial" && process.env.GITHUB_ENV) {
      await appendFile(process.env.GITHUB_ENV, "SYNC_STATUS=partial\n");
    }

    const stepCounts = steps.map((s) => `${s.step}=${s.count}`).join(", ");
    const failed = steps
      .filter((s) => !s.ok)
      .map((s) => `${s.step} (${s.error})`)
      .join(", ");
    console.log(
      `${MODE ? `${MODE} ` : ""}Sync ${status}: ${teamCount} teams, ${stepCounts} for ${year}.${failed ? ` Failed: ${failed}` : ""}`,
    );

    if (OUT_FILE) {
      await writePlanned(OUT_FILE);
      console.log(`[out] planned row sets written to ${OUT_FILE}`);
    }
  } catch (err) {
    await logRun({
      status: "failed",
      scope: "weekly",
      seasonId,
      week: currentWeek,
      message: buildRunMessage(year, currentWeek, [
        ...steps,
        { step: "setup", ok: false, count: 0, error: err instanceof Error ? err.message : String(err) },
      ]),
      startedAt,
    });
    console.error("Sync failed:", err);
    process.exit(1);
  }
}

main();
