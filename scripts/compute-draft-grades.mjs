// Computes `draft_pick_grades` for a season (see AGENTS.md
// "Seasons are immutable once locked" and ROADMAP.md 3.5.2 "Draft
// grading"). Two independent gradings, both explained in detail in
// src/lib/grading/draftGrades.ts's header comment — THIS FILE MIRRORS
// THAT MODULE'S LOGIC IN PLAIN JS (same pattern as ESPN_STAT_ID_TO_KEY in
// backfill-supabase.mjs, duplicated because this one-off script runs
// without a TypeScript toolchain). Keep the two in sync.
//
//   1. End-of-season Regrade (VOE): pooled pick-slot decay curve built
//      purely from this league's own draft_picks + lineup_entries.points,
//      no external data.
//   2. Draft Night Grade (curved, ADP-based): needs
//      data/history/adp-{year}.json (see scripts/fetch-historical-adp.mjs).
//      Inherently approximate — see the data_gaps row this script writes.
//
// Run with:
//   node --env-file=.env.local scripts/fetch-historical-adp.mjs   (once)
//   node --env-file=.env.local scripts/compute-draft-grades.mjs --year 2026
//       writes grades for that season's picks only (Q8, freeze grades:
//       earlier seasons feed the decay curve as inputs but are never
//       written — their draft_pick_grades rows stay byte-identical
//       across a later season's lock).
//   node --env-file=.env.local scripts/compute-draft-grades.mjs
//       REFUSED in write mode: without --year there's no way to limit
//       writes to the season being locked, so the run exits instead of
//       upserting locked seasons' rows (Q8).
//   node --env-file=.env.local scripts/compute-draft-grades.mjs --dry-run --year 2026
//       in-memory only: grades that season's picks without the
//       locked-only filter, prints the rows as JSON, writes nothing
//       (plan P3 — a null-points check fires loudly first, see below).
//
//   --dry-run without --year still previews every locked season.

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { dryRunFetch } from "./lib/sync-helpers.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const DRY_RUN = process.argv.includes("--dry-run");
const yearFlagIndex = process.argv.indexOf("--year");
const YEAR = yearFlagIndex >= 0 ? Number(process.argv[yearFlagIndex + 1]) : null;
if (yearFlagIndex >= 0 && !Number.isInteger(YEAR)) {
  console.error("--year requires a number.");
  process.exit(1);
}

// Q8 (owner decision 2026-12-08): writes only ever touch the --year
// season's draft_pick_grades rows — locked seasons feed the curve as
// inputs and must stay byte-identical across a later season's lock.
// Without --year there is no write scope, so write mode refuses
// outright; --dry-run stays open for all-seasons previews.
if (!DRY_RUN && YEAR == null) {
  console.error(
    "compute-draft-grades: refusing to write without --year Y. " +
      "Grades freeze per season (Q8): pass the season being locked, or use --dry-run to preview.",
  );
  process.exit(1);
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: { autoRefreshToken: false, persistSession: false },
    global:
      DRY_RUN && process.env.NEXT_PUBLIC_SUPABASE_URL
        ? { fetch: dryRunFetch(process.env.NEXT_PUBLIC_SUPABASE_URL, fetch) }
        : undefined,
  },
);

function log(...args) {
  console.log("[compute-draft-grades]", ...args);
}
function warn(...args) {
  console.warn("[compute-draft-grades warn]", ...args);
}
function loadJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), "utf-8"));
}

// ---- mirrors src/lib/grading/draftGrades.ts — keep in sync ----

const REGRADE_BANDS = [
  { min: 60, grade: "A+" },
  { min: 40, grade: "A" },
  { min: 25, grade: "A-" },
  { min: 15, grade: "B+" },
  { min: 5, grade: "B" },
  { min: -5, grade: "B-" },
  { min: -15, grade: "C+" },
  { min: -25, grade: "C" },
  { min: -40, grade: "C-" },
  { min: -60, grade: "D" },
  { min: Number.NEGATIVE_INFINITY, grade: "F" },
];

const DRAFT_NIGHT_PERCENTILE_BANDS = [
  { min: 0.95, grade: "A+" },
  { min: 0.85, grade: "A" },
  { min: 0.75, grade: "A-" },
  { min: 0.6, grade: "B+" },
  { min: 0.45, grade: "B" },
  { min: 0.3, grade: "B-" },
  { min: 0.2, grade: "C+" },
  { min: 0.1, grade: "C" },
  { min: 0.05, grade: "C-" },
  { min: 0.02, grade: "D" },
  { min: Number.NEGATIVE_INFINITY, grade: "F" },
];

function bandFor(value, bands) {
  for (const band of bands) {
    if (value >= band.min) return band.grade;
  }
  return bands[bands.length - 1].grade;
}

function poolAdjacentViolatorsNonIncreasing(entries) {
  const blocks = entries.map((e) => ({
    value: e.value,
    weight: Math.max(e.weight, 0.0001),
    count: 1,
  }));
  let i = 0;
  while (i < blocks.length - 1) {
    if (blocks[i].value < blocks[i + 1].value) {
      const a = blocks[i];
      const b = blocks[i + 1];
      const mergedWeight = a.weight + b.weight;
      const merged = {
        value: (a.value * a.weight + b.value * b.weight) / mergedWeight,
        weight: mergedWeight,
        count: a.count + b.count,
      };
      blocks.splice(i, 2, merged);
      i = Math.max(i - 1, 0);
    } else {
      i += 1;
    }
  }
  const flat = [];
  for (const block of blocks) {
    for (let k = 0; k < block.count; k += 1) flat.push(block.value);
  }
  return flat;
}

function computeExpectedPointsByRound(picks) {
  const rounds = [...new Set(picks.map((p) => p.round))].sort((a, b) => a - b);
  const byRound = new Map();
  for (const pick of picks) {
    if (pick.seasonPoints == null) continue;
    const bucket = byRound.get(pick.round) ?? { total: 0, count: 0 };
    bucket.total += pick.seasonPoints;
    bucket.count += 1;
    byRound.set(pick.round, bucket);
  }
  const averages = rounds.map((round) => {
    const bucket = byRound.get(round);
    return { round, value: bucket ? bucket.total / bucket.count : 0, weight: bucket?.count ?? 0 };
  });
  const smoothed = poolAdjacentViolatorsNonIncreasing(averages);
  const result = new Map();
  smoothed.forEach((value, idx) => result.set(averages[idx].round, value));
  return result;
}

function computeRegrade(picks) {
  const expectedByRound = computeExpectedPointsByRound(picks);
  const withVoe = picks.map((pick) => {
    const expectedPoints = expectedByRound.get(pick.round) ?? null;
    const voe =
      pick.seasonPoints != null && expectedPoints != null
        ? pick.seasonPoints - expectedPoints
        : null;
    return { pick, expectedPoints, voe };
  });

  const rankBySeason = new Map();
  for (const entry of withVoe) {
    if (entry.voe == null) continue;
    const list = rankBySeason.get(entry.pick.seasonId) ?? [];
    list.push({ draftPickId: entry.pick.draftPickId, voe: entry.voe });
    rankBySeason.set(entry.pick.seasonId, list);
  }
  const rankByPickId = new Map();
  for (const list of rankBySeason.values()) {
    list.sort((a, b) => b.voe - a.voe);
    list.forEach((entry, idx) => rankByPickId.set(entry.draftPickId, idx + 1));
  }

  return withVoe.map(({ pick, expectedPoints, voe }) => ({
    draftPickId: pick.draftPickId,
    expectedPoints,
    voe,
    regradeGrade: voe != null ? bandFor(voe, REGRADE_BANDS) : null,
    regradeRank: rankByPickId.get(pick.draftPickId) ?? null,
  }));
}

function percentileRank(sorted, value) {
  if (sorted.length <= 1) return 0.5;
  let below = 0;
  let equal = 0;
  for (const v of sorted) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  return (below + equal / 2) / sorted.length;
}

function computeDraftNightGrade(picks) {
  const withReach = picks.map((pick) => ({
    pick,
    reachValue: pick.adpAtPick != null ? pick.overallPick - pick.adpAtPick : null,
  }));
  const bySeasonSorted = new Map();
  for (const entry of withReach) {
    if (entry.reachValue == null) continue;
    const list = bySeasonSorted.get(entry.pick.seasonId) ?? [];
    list.push(entry.reachValue);
    bySeasonSorted.set(entry.pick.seasonId, list);
  }
  for (const list of bySeasonSorted.values()) list.sort((a, b) => a - b);

  return withReach.map(({ pick, reachValue }) => {
    if (reachValue == null) {
      return { draftPickId: pick.draftPickId, reachValue: null, draftNightGrade: null };
    }
    const sorted = bySeasonSorted.get(pick.seasonId) ?? [reachValue];
    const percentile = percentileRank(sorted, reachValue);
    return {
      draftPickId: pick.draftPickId,
      reachValue,
      draftNightGrade: bandFor(percentile, DRAFT_NIGHT_PERCENTILE_BANDS),
    };
  });
}

// ---- name matching (this script only — not part of draftGrades.ts) ----

// Mascot each of our `players` rows uses for D/ST (see backfill-supabase.mjs
// ESPN_POSITION_MAP: position 16 -> "DST", full_name = "<Mascot> D/ST"),
// keyed by FFC's "team" abbreviation for its "<City> Defense" DEF rows.
const MASCOT_BY_TEAM_ABBR = {
  ARI: "Cardinals", ATL: "Falcons", BAL: "Ravens", BUF: "Bills",
  CAR: "Panthers", CHI: "Bears", CIN: "Bengals", CLE: "Browns",
  DAL: "Cowboys", DEN: "Broncos", DET: "Lions", GB: "Packers",
  HOU: "Texans", IND: "Colts", JAX: "Jaguars", KC: "Chiefs",
  LAC: "Chargers", LAR: "Rams", LV: "Raiders", MIA: "Dolphins",
  MIN: "Vikings", NE: "Patriots", NO: "Saints", NYG: "Giants",
  NYJ: "Jets", PHI: "Eagles", PIT: "Steelers", SEA: "Seahawks",
  SF: "49ers", TB: "Buccaneers", TEN: "Titans", WAS: "Commanders",
};

function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/[.']/g, "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Builds a normalized-name -> our internal player lookup, including a
 * D/ST entry per FFC team abbreviation (see MASCOT_BY_TEAM_ABBR). */
function buildPlayerLookup(players) {
  const byName = new Map();
  for (const p of players) {
    if (p.position === "DST") continue;
    byName.set(normalizeName(p.full_name), p);
  }
  const dstByMascot = new Map();
  for (const p of players) {
    if (p.position !== "DST") continue;
    // full_name is "<Mascot> D/ST"
    const mascot = p.full_name.replace(/\s*D\/ST$/i, "").trim();
    dstByMascot.set(mascot, p);
  }
  return { byName, dstByMascot };
}

function matchAdpPlayer(adpPlayer, lookup) {
  if (adpPlayer.position === "DEF") {
    const mascot = MASCOT_BY_TEAM_ABBR[adpPlayer.team];
    if (!mascot) return null;
    return lookup.dstByMascot.get(mascot) ?? null;
  }
  return lookup.byName.get(normalizeName(adpPlayer.name)) ?? null;
}

/** Day-precision comparison: is the ADP file's `meta.end_date`
 * ("YYYY-MM-DD") after the league's own draft day? `leagueDraftDate` is
 * whatever fetch-historical-adp.mjs wrote — an ISO string (ESPN's ms
 * epoch converted at fetch time). Absent on pre-2026 files; those years
 * change nothing. */
function adpWindowAfterDraft(adpData) {
  const endDate = adpData?.meta?.end_date;
  const draftDate = adpData?.leagueDraftDate;
  if (typeof endDate !== "string" || draftDate == null) return null;
  const ms = new Date(draftDate).getTime();
  if (Number.isNaN(ms)) return null;
  const draftDay = new Date(ms).toISOString().slice(0, 10);
  return endDate > draftDay ? { endDate, draftDay } : null;
}

// ---- main ----

// PostgREST caps responses at 1000 rows. Page every read that can grow
// past that with .range(), ordered on a unique column so pages are
// stable, and stop only on an empty page.
async function fetchAllRows(query, orderBy) {
  const rows = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await query.order(orderBy).range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length === 0) break;
    from += pageSize;
  }
  return rows;
}

async function main() {
  log("loading locked seasons, draft picks, players, lineup entries...");

  // Curve inputs are always every locked season. --year Y adds that
  // season to the input set even when it isn't locked yet (the
  // lock-season --confirm flow locks first, but a manual run shouldn't
  // depend on that ordering); the WRITE set below is then narrowed to
  // just that year, so input seasons' rows are never touched (Q8).
  let seasonsQuery = supabase.from("seasons").select("id, year, is_locked");
  if (DRY_RUN && YEAR != null) {
    seasonsQuery = seasonsQuery.eq("year", YEAR);
  } else {
    seasonsQuery = seasonsQuery.eq("is_locked", true);
  }
  const { data: seasons, error: seasonsErr } = await seasonsQuery;
  if (seasonsErr) throw seasonsErr;
  const seasonRows = seasons ?? [];
  if (YEAR != null && !seasonRows.some((s) => s.year === YEAR)) {
    const { data: target, error: targetErr } = await supabase
      .from("seasons")
      .select("id, year, is_locked")
      .eq("year", YEAR);
    if (targetErr) throw targetErr;
    if (!target || target.length !== 1) {
      throw new Error(`Expected exactly one season with year ${YEAR}, found ${(target ?? []).length}.`);
    }
    seasonRows.push(target[0]);
  }
  if (seasonRows.length === 0) {
    log(YEAR != null ? `no season ${YEAR} in scope — nothing to grade.` : "no locked seasons found — nothing to grade.");
    return;
  }
  const seasonIds = seasonRows.map((s) => s.id);
  const yearBySeasonId = new Map(seasonRows.map((s) => [s.id, s.year]));

  const picks = await fetchAllRows(
    supabase
      .from("draft_picks")
      .select("id, season_id, round, overall_pick, team_id, player_id")
      .in("season_id", seasonIds),
    "id",
  );

  const players = await fetchAllRows(
    supabase.from("players").select("id, full_name, position"),
    "id",
  );
  const playerById = new Map(players.map((p) => [p.id, p]));

  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("id, season_id")
    .in("season_id", seasonIds);
  if (teamsErr) throw teamsErr;
  const seasonIdByTeamId = new Map(teams.map((t) => [t.id, t.season_id]));

  const lineupEntries = await fetchAllRows(
    supabase
      .from("lineup_entries")
      .select("player_id, team_id, week, points")
      .in("team_id", teams.map((t) => t.id)),
    "id",
  );

  // season_points per (player_id, season_id)
  const seasonPointsByPlayerSeason = new Map();
  for (const entry of lineupEntries) {
    if (entry.points == null) continue;
    const seasonId = seasonIdByTeamId.get(entry.team_id);
    if (!seasonId) continue;
    const key = `${entry.player_id}|${seasonId}`;
    seasonPointsByPlayerSeason.set(
      key,
      (seasonPointsByPlayerSeason.get(key) ?? 0) + entry.points,
    );
  }

  // Fail loudly on null points in final weeks (P3): a null row in a
  // played week silently undercounts season_points. Final (season, week)
  // = every matchup in it is_final — mirror of checks.ts finalWeeks
  // (this file stays plain JS; keep the two in sync).
  const matchups = await fetchAllRows(
    supabase
      .from("matchups")
      .select("season_id, week, is_final")
      .in("season_id", seasonIds),
    "id",
  );
  const weekFinal = new Map();
  for (const m of matchups) {
    const key = `${m.season_id}:${m.week}`;
    weekFinal.set(key, (weekFinal.get(key) ?? true) && m.is_final);
  }
  const finalWeekSet = new Set(
    [...weekFinal].filter(([, ok]) => ok).map(([key]) => key),
  );
  const nullPointsFinalWeeks = new Map();
  for (const entry of lineupEntries) {
    if (entry.points != null) continue;
    const seasonId = seasonIdByTeamId.get(entry.team_id);
    if (!seasonId || !finalWeekSet.has(`${seasonId}:${entry.week}`)) continue;
    const key = `${seasonId}:${entry.week}`;
    nullPointsFinalWeeks.set(key, (nullPointsFinalWeeks.get(key) ?? 0) + 1);
  }
  const nullPointReport = [...nullPointsFinalWeeks].map(([key, count]) => {
    const [seasonId, week] = key.split(":");
    return { season_id: seasonId, year: yearBySeasonId.get(seasonId), week: Number(week), rows: count };
  });
  if (!DRY_RUN && nullPointReport.length > 0) {
    throw new Error(
      `lineup_entries.points is null on ${nullPointReport.reduce((n, r) => n + r.rows, 0)} rows in final weeks ` +
        JSON.stringify(nullPointReport) +
        " — run scripts/fill-lineup-points.ts first (P3).",
    );
  }

  // ADP lookup per year
  const adpLookupByYear = new Map();
  const lateAdpWindows = []; // P4c: years whose ADP window postdates the draft
  for (const season of seasonRows) {
    try {
      const adpData = loadJson(`data/history/adp-${season.year}.json`);
      const late = adpWindowAfterDraft(adpData);
      if (late) {
        lateAdpWindows.push({ year: season.year, ...late });
      }
      const playerLookup = buildPlayerLookup(players);
      const adpByInternalPlayerId = new Map();
      let unmatched = 0;
      for (const adpPlayer of adpData.players) {
        const matched = matchAdpPlayer(adpPlayer, playerLookup);
        if (matched) {
          // Keep the lowest (best/earliest) ADP if a name collides more
          // than once — shouldn't happen given the position check, but
          // never silently overwrite with a worse match.
          const existing = adpByInternalPlayerId.get(matched.id);
          if (existing == null || adpPlayer.adp < existing) {
            adpByInternalPlayerId.set(matched.id, adpPlayer.adp);
          }
        } else {
          unmatched += 1;
        }
      }
      adpLookupByYear.set(season.year, adpByInternalPlayerId);
      log(season.year, "ADP matched", adpByInternalPlayerId.size, "of", adpData.players.length, `(${unmatched} unmatched)`);
    } catch (err) {
      warn(season.year, "no ADP file found — run fetch-historical-adp.mjs first. Skipping Draft Night Grade for this year.", err.message);
      adpLookupByYear.set(season.year, new Map());
    }
  }

  // Build gradable picks
  let unmatchedDraftedPlayers = 0;
  let picksWithNoAdp = 0;
  const gradablePicks = picks.map((pick) => {
    const seasonId = pick.season_id;
    const year = yearBySeasonId.get(seasonId);
    const seasonPoints = pick.player_id
      ? seasonPointsByPlayerSeason.get(`${pick.player_id}|${seasonId}`) ?? null
      : null;
    const adpMap = adpLookupByYear.get(year) ?? new Map();
    const adpAtPick = pick.player_id ? adpMap.get(pick.player_id) ?? null : null;
    if (pick.player_id && !playerById.has(pick.player_id)) unmatchedDraftedPlayers += 1;
    if (pick.player_id && adpAtPick == null) picksWithNoAdp += 1;
    return {
      draftPickId: pick.id,
      seasonId,
      round: pick.round,
      overallPick: pick.overall_pick,
      seasonPoints,
      adpAtPick,
    };
  });

  log("computing regrade + draft night grade for", gradablePicks.length, "picks...");
  const regrades = computeRegrade(gradablePicks);
  const draftNights = computeDraftNightGrade(gradablePicks);
  const regradeByPickId = new Map(regrades.map((r) => [r.draftPickId, r]));
  const draftNightByPickId = new Map(draftNights.map((r) => [r.draftPickId, r]));

  const rows = gradablePicks.map((pick) => {
    const regrade = regradeByPickId.get(pick.draftPickId);
    const draftNight = draftNightByPickId.get(pick.draftPickId);
    return {
      draft_pick_id: pick.draftPickId,
      season_points: pick.seasonPoints,
      expected_points: regrade.expectedPoints,
      voe: regrade.voe,
      regrade_grade: regrade.regradeGrade,
      regrade_rank: regrade.regradeRank,
      adp_at_pick: pick.adpAtPick,
      reach_value: draftNight.reachValue,
      draft_night_grade: draftNight.draftNightGrade,
    };
  });

  if (DRY_RUN) {
    console.log(
      JSON.stringify(
        { years: seasonRows.map((s) => s.year), nullPointsInFinalWeeks: nullPointReport, rows },
        null,
        2,
      ),
    );
    if (nullPointReport.length > 0) {
      warn("final (season, week)s still have null lineup points — the P3 fill is not complete.");
      process.exitCode = 1;
    }
    return;
  }

  // Q8 freeze-write: the curve was computed over every locked season,
  // but the upsert is narrowed to the --year season's picks only. Other
  // seasons' draft_pick_grades rows stay byte-identical — verified by
  // the Q8 acceptance (2023–2025 rows identical before/after locking
  // 2026).
  const yearSeasonIds = new Set(
    seasonRows.filter((s) => s.year === YEAR).map((s) => s.id),
  );
  const seasonIdByPickId = new Map(picks.map((p) => [p.id, p.season_id]));
  const rowsToWrite = rows.filter((r) =>
    yearSeasonIds.has(seasonIdByPickId.get(r.draft_pick_id)),
  );

  log(`upserting ${rowsToWrite.length} draft_pick_grades rows for season ${YEAR} (${rows.length - rowsToWrite.length} input rows skipped)...`);
  const chunkSize = 500;
  for (let i = 0; i < rowsToWrite.length; i += chunkSize) {
    const chunk = rowsToWrite.slice(i, i + chunkSize);
    const { error } = await supabase
      .from("draft_pick_grades")
      .upsert(chunk, { onConflict: "draft_pick_id" });
    if (error) throw new Error(`draft_pick_grades upsert failed: ${error.message}`);
  }

  await recordDataGap(picksWithNoAdp, unmatchedDraftedPlayers, gradablePicks.length, lateAdpWindows);

  log("done");
}

async function recordDataGap(picksWithNoAdp, unmatchedDraftedPlayers, totalPicks, lateAdpWindows = []) {
  // P4c: when a season's ADP window closed after this league's own draft
  // date, that year's Draft Night Grade compares picks to a market that
  // had already seen preseason (and part of week 1) — say so in the row.
  const lateNote =
    lateAdpWindows.length === 0
      ? ""
      : " Additionally, for " +
        lateAdpWindows
          .map(
            (w) =>
              `${w.year} (league draft ${w.draftDay}, FFC ADP window ending ${w.endDate})`,
          )
          .join(", ") +
        ", the ADP window closed after this league's own draft, so that " +
        "year's Draft Night Grade is less comparable than other years'.";
  const description =
    "Draft Night Grade uses Fantasy Football Calculator's public historical " +
    "PPR ADP (fantasyfootballcalculator.com/api/v1/adp/ppr), a market-wide " +
    "consensus across that site's whole user base — not this league's own " +
    "draft date, 8-team format (2023 only), or draftees. Players are matched " +
    "to our `players` table by normalized name (D/ST by team mascot); " +
    `${picksWithNoAdp} of ${totalPicks} picks had no ADP match and were left ` +
    "null rather than guessed. season_points come from stored lineup " +
    "points, which match ESPN for every graded pick in 2023-2025 (verified " +
    "2026-12-10); the 2023 per-position rushing values were added to " +
    "scoring_rules on 2026-12-10, so a recompute from stat_lines also " +
    "matches ESPN." +
    lateNote;
  const assumption =
    "Treat Draft Night Grade as an approximate, third-party-sourced " +
    "estimate ('vs. market ADP') rather than ground truth; Regrade/VOE is " +
    "exact for every season.";

  const { data: existing, error: existingErr } = await supabase
    .from("data_gaps")
    .select("id")
    .eq("scope", "draft")
    .ilike("description", "Draft Night Grade uses Fantasy Football Calculator%")
    .limit(1);
  if (existingErr) throw existingErr;

  if (existing && existing.length > 0) {
    const { error } = await supabase
      .from("data_gaps")
      .update({ description, assumption })
      .eq("id", existing[0].id);
    if (error) throw error;
    log("updated existing data_gaps row", existing[0].id);
    return;
  }

  const { error } = await supabase
    .from("data_gaps")
    .insert({ scope: "draft", description, assumption, season_id: null });
  if (error) throw error;
  log("logged data_gaps row for draft grading approximations,", unmatchedDraftedPlayers, "unmatched drafted players");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
