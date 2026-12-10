/**
 * Shared lineup-points fill logic (plan P3, finding F-03).
 *
 * `lineup_entries.points` is computed from stat_lines and the season's
 * scoring_rules through the one scoring function,
 * src/lib/scoring/engine.ts (AGENTS.md invariant #1 — scoring is data).
 * ESPN's `appliedTotal` is a cross-check only: rows differing by more
 * than ESPN_TOLERANCE are reported and, in write mode, recorded to
 * data_gaps.
 *
 * computeLineupPoints is pure (unit-tested against fixtures);
 * runLineupPointsFill does the paginated DB reads and batched writes so
 * both scripts/fill-lineup-points.ts and the stats step of
 * scripts/sync-espn.mjs share one implementation.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { computePoints } from "../../src/lib/scoring/engine.ts";
import type { ScoringRule, StatLine } from "../../src/lib/scoring/types.ts";
import { ESPN_STAT_ID_TO_KEY } from "../../src/lib/providers/espn/mappings.ts";
import {
  finalWeeks as finalWeekKeys,
  SCORE_TOLERANCE,
  type MatchupRow,
} from "../../src/lib/integrity/checks.ts";
import { fetchAllRows, fetchAllRowsIn } from "../../src/lib/data/fetchAllRows.ts";
import type { Database } from "../../src/lib/supabase/database.types.ts";
import { statRowsForWeek } from "./sync-helpers.mjs";

/** |ours − ESPN appliedTotal| above this is a cross-check failure. */
export const ESPN_TOLERANCE = 0.005;

export type SeasonRef = Pick<
  Database["public"]["Tables"]["seasons"]["Row"],
  "id" | "year" | "is_locked"
>;

export type LineupEntryRow = Pick<
  Database["public"]["Tables"]["lineup_entries"]["Row"],
  "id" | "team_id" | "week" | "player_id" | "slot_code" | "is_starter"
>;

export type ScoringRuleRow = Pick<
  Database["public"]["Tables"]["scoring_rules"]["Row"],
  | "stat_key"
  | "points_per_unit"
  | "flat_bonus"
  | "min_value"
  | "max_value"
  | "position_filter"
>;

export type StatLineRow = Pick<
  Database["public"]["Tables"]["stat_lines"]["Row"],
  "player_id" | "week" | "stat_key" | "value"
>;

/** scoring_rules row -> engine ScoringRule (the snake->camel join). */
export function toScoringRule(row: ScoringRuleRow): ScoringRule {
  return {
    statKey: row.stat_key,
    pointsPerUnit: row.points_per_unit,
    flatBonus: row.flat_bonus,
    minValue: row.min_value,
    maxValue: row.max_value,
    positionFilter: row.position_filter,
  };
}

/**
 * M-05 rule coverage: every stat_key the season's scoring_rules expect
 * must be produced by the ESPN stat map — an unmapped key can never be
 * scored, so this throws before any points are written.
 */
export function assertRuleCoverage(rules: readonly ScoringRuleRow[]): void {
  const known = new Set(Object.values(ESPN_STAT_ID_TO_KEY));
  const unmapped = [...new Set(rules.map((r) => r.stat_key))].filter(
    (key) => !known.has(key),
  );
  if (unmapped.length > 0) {
    throw new Error(
      `scoring_rules stat_keys not produced by the ESPN stat map: ${unmapped.join(", ")}`,
    );
  }
}

export interface ComputedLineupRow {
  lineup_entry_id: string;
  week: number;
  team_espn_id: string | null;
  player_id: string;
  is_starter: boolean;
  points: number;
  espn_applied_total: number | null;
}

export interface StarterSum {
  week: number;
  team_id: string;
  team_espn_id: string | null;
  ours: number;
  matchup_score: number;
  diff: number;
}

export interface ZeroStatStarter {
  week: number;
  team_id: string;
  team_espn_id: string | null;
  player_id: string;
  player_name: string | null;
}

export interface EspnMismatch {
  week: number;
  team_id: string;
  team_espn_id: string | null;
  player_id: string;
  player_name: string | null;
  ours: number;
  espn: number;
  diff: number;
}

export interface UnknownPositionPlayer {
  player_id: string;
  player_name: string | null;
}

export interface LineupPointsComputation {
  rows: ComputedLineupRow[];
  starterSums: StarterSum[];
  zeroStatStarters: ZeroStatStarter[];
  espnMismatches: EspnMismatch[];
  unknownPositions: UnknownPositionPlayer[];
}

export interface ComputeLineupPointsOptions {
  entries: readonly LineupEntryRow[];
  statLines: readonly StatLineRow[];
  rules: readonly ScoringRule[];
  year: number;
  /** player_id -> players.position ('QB', 'RB', ..., 'DST', 'UNKNOWN'). */
  positionByPlayer: ReadonlyMap<string, string>;
  /** player_id -> players.full_name, for readable reports. */
  nameByPlayer?: ReadonlyMap<string, string>;
  /** team_id -> teams.espn_team_id. */
  teamEspnId?: ReadonlyMap<string, string>;
  /** Matchup rows for the computed weeks; starter sums are emitted per side. */
  matchups?: readonly MatchupRow[];
  /** `${player_id}|${week}` -> ESPN appliedTotal (cross-check only). */
  espnAppliedTotals?: ReadonlyMap<string, number>;
}

/**
 * Whole-cents comparison from checks.ts's starter-sum rule: numeric(8,2)
 * scores make 25.01 - 25 = 0.0100000001, so compare rounded cents.
 */
export function starterSumMismatch(ours: number, score: number): boolean {
  const diffCents = Math.abs(Math.round(ours * 100) - Math.round(score * 100));
  return diffCents > Math.round(SCORE_TOLERANCE * 100);
}

/**
 * Compute every lineup row's points (starters, bench and IR — draft
 * grades sum all rows) and build the review sets: per-team-week starter
 * sums vs the matchup score, final-week starters with zero stat lines
 * (scored 0 — a report, not a STOP, per the 2026-12-10 owner decision),
 * ESPN appliedTotal mismatches, and players whose position can't be
 * resolved ('UNKNOWN' or missing — position-filtered rules can't be
 * scored for them, so the caller must STOP).
 */
export function computeLineupPoints(
  opts: ComputeLineupPointsOptions,
): LineupPointsComputation {
  const {
    entries,
    statLines,
    rules,
    year,
    positionByPlayer,
    nameByPlayer,
    teamEspnId,
    matchups = [],
    espnAppliedTotals,
  } = opts;

  const nameOf = (playerId: string): string | null =>
    nameByPlayer?.get(playerId) ?? null;
  const espnIdOf = (teamId: string): string | null =>
    teamEspnId?.get(teamId) ?? null;
  const keyOf = (playerId: string, week: number): string =>
    `${playerId}|${week}`;

  const linesByPlayerWeek = new Map<string, StatLine[]>();
  for (const line of statLines) {
    const key = keyOf(line.player_id, line.week);
    const list = linesByPlayerWeek.get(key) ?? [];
    list.push({
      playerId: line.player_id,
      year,
      week: line.week,
      statKey: line.stat_key,
      value: line.value,
      position: positionByPlayer.get(line.player_id),
    });
    linesByPlayerWeek.set(key, list);
  }

  const seenPlayers = new Map<string, UnknownPositionPlayer>();
  for (const entry of entries) {
    if (seenPlayers.has(entry.player_id)) continue;
    const position = positionByPlayer.get(entry.player_id);
    if (position == null || position === "UNKNOWN") {
      seenPlayers.set(entry.player_id, {
        player_id: entry.player_id,
        player_name: nameOf(entry.player_id),
      });
    }
  }

  // Every matchup row belongs to the one season being filled (the caller
  // filters by season_id), so the first row's season_id keys the
  // final-week set for all entries.
  const seasonId = matchups[0]?.season_id;
  const finalKeys = finalWeekKeys([...matchups]);
  const isFinalWeek = (week: number): boolean =>
    seasonId != null && finalKeys.has(`${seasonId}:${week}`);

  const rows: ComputedLineupRow[] = [];
  const zeroStatStarters: ZeroStatStarter[] = [];
  const espnMismatches: EspnMismatch[] = [];
  const starterPoints = new Map<string, number>();

  for (const entry of entries) {
    const key = keyOf(entry.player_id, entry.week);
    const lines = linesByPlayerWeek.get(key);
    const points = computePoints(lines ?? [], [...rules]);
    const applied = espnAppliedTotals?.get(key) ?? null;

    rows.push({
      lineup_entry_id: entry.id,
      week: entry.week,
      team_espn_id: espnIdOf(entry.team_id),
      player_id: entry.player_id,
      is_starter: entry.is_starter,
      points,
      espn_applied_total: applied,
    });

    if (entry.is_starter) {
      const starterKey = `${entry.team_id}|${entry.week}`;
      starterPoints.set(
        starterKey,
        (starterPoints.get(starterKey) ?? 0) + points,
      );
      if ((!lines || lines.length === 0) && isFinalWeek(entry.week)) {
        zeroStatStarters.push({
          week: entry.week,
          team_id: entry.team_id,
          team_espn_id: espnIdOf(entry.team_id),
          player_id: entry.player_id,
          player_name: nameOf(entry.player_id),
        });
      }
    }

    if (applied != null && Math.abs(points - applied) > ESPN_TOLERANCE) {
      espnMismatches.push({
        week: entry.week,
        team_id: entry.team_id,
        team_espn_id: espnIdOf(entry.team_id),
        player_id: entry.player_id,
        player_name: nameOf(entry.player_id),
        ours: points,
        espn: applied,
        diff: Math.round((points - applied) * 10000) / 10000,
      });
    }
  }

  const starterSums: StarterSum[] = [];
  for (const m of matchups) {
    if (!m.is_final) continue;
    const sides: [string, number | null][] = [
      [m.home_team_id, m.home_score],
      [m.away_team_id, m.away_score],
    ];
    for (const [teamId, score] of sides) {
      if (score == null) continue;
      const ours = starterPoints.get(`${teamId}|${m.week}`) ?? 0;
      starterSums.push({
        week: m.week,
        team_id: teamId,
        team_espn_id: espnIdOf(teamId),
        ours,
        matchup_score: score,
        diff: Math.round((ours - score) * 10000) / 10000,
      });
    }
  }

  rows.sort((a, b) => a.lineup_entry_id.localeCompare(b.lineup_entry_id));
  starterSums.sort(
    (a, b) => a.week - b.week || a.team_id.localeCompare(b.team_id),
  );
  zeroStatStarters.sort(
    (a, b) => a.week - b.week || a.player_id.localeCompare(b.player_id),
  );
  espnMismatches.sort(
    (a, b) => a.week - b.week || a.player_id.localeCompare(b.player_id),
  );
  const unknownPositions = [...seenPlayers.values()].sort((a, b) =>
    a.player_id.localeCompare(b.player_id),
  );

  return {
    rows,
    starterSums,
    zeroStatStarters,
    espnMismatches,
    unknownPositions,
  };
}

export interface FillResult extends LineupPointsComputation {
  rowsWritten: number;
}

export interface RunFillOptions {
  supabase: SupabaseClient<Database>;
  season: SeasonRef;
  weeks: number[];
  /**
   * Cross-check source: returns an `mBoxscore&scoringPeriodId=W` payload
   * (archived or freshly fetched). When omitted the ESPN cross-check is
   * skipped and espn_applied_total comes out null.
   */
  fetchBoxscore?: (week: number) => Promise<unknown>;
  /**
   * true = update lineup_entries.points by id (plus data_gaps rows for
   * ESPN mismatches). false = compute only; the STOP conditions are
   * still reported in the result but nothing throws after compute.
   */
  write: boolean;
}

/** Max in-flight points updates per batch (one PATCH per lineup row). */
const UPDATE_BATCH = 32;

/**
 * Load the season's rules/teams/entries/stat lines/players/matchups and
 * the ESPN applied totals, run computeLineupPoints, then — in write
 * mode — log the zero-stat starters (they score 0; not a STOP, owner
 * decision 2026-12-10), STOP on starter-sum mismatches and unknown
 * positions, and update only lineup_entries.points by id. Locked
 * seasons are refused outright.
 */
export async function runLineupPointsFill(
  opts: RunFillOptions,
): Promise<FillResult> {
  const { supabase, season, weeks, fetchBoxscore, write } = opts;
  if (write && season.is_locked) {
    throw new Error(
      `Season ${season.year} is locked; lineup points are read-only.`,
    );
  }

  // lineup_entries has no season column, so its read is scoped through
  // the season's teams; they must be fetched before the rest can run.
  const teams = await fetchAllRows((from, to) =>
    supabase
      .from("teams")
      .select("id, espn_team_id")
      .eq("season_id", season.id)
      .order("id")
      .range(from, to),
  );
  const teamIds = teams.map((t) => t.id);
  const teamEspnId = new Map<string, string>();
  for (const t of teams) {
    if (t.espn_team_id != null) teamEspnId.set(t.id, t.espn_team_id);
  }

  const [rules, entries, statLines, matchups] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("scoring_rules")
        .select(
          "stat_key, points_per_unit, flat_bonus, min_value, max_value, position_filter",
        )
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    ),
    fetchAllRowsIn(teamIds, (idChunk, from, to) =>
      supabase
        .from("lineup_entries")
        .select("id, team_id, week, player_id, slot_code, is_starter")
        .in("team_id", idChunk)
        .in("week", weeks)
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("stat_lines")
        .select("player_id, week, stat_key, value")
        .eq("year", season.year)
        .in("week", weeks)
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select(
          "id, season_id, week, home_team_id, away_team_id, home_score, away_score, is_playoff, is_championship, is_final",
        )
        .eq("season_id", season.id)
        .in("week", weeks)
        .order("id")
        .range(from, to),
    ),
  ]);

  assertRuleCoverage(rules);

  const playerIds = [...new Set(entries.map((e) => e.player_id))];
  const players = await fetchAllRowsIn(playerIds, (idChunk, from, to) =>
    supabase
      .from("players")
      .select("id, full_name, position")
      .in("id", idChunk)
      .order("id")
      .range(from, to),
  );
  const positionByPlayer = new Map<string, string>();
  const nameByPlayer = new Map<string, string>();
  for (const p of players) {
    positionByPlayer.set(p.id, p.position);
    nameByPlayer.set(p.id, p.full_name);
  }
  // ESPN cross-check: appliedTotal per player-week, keyed back to our
  // internal player ids through player_external_ids (provider ids never
  // live on players/stat_lines — AGENTS.md invariant #2).
  let espnAppliedTotals: Map<string, number> | undefined;
  if (fetchBoxscore) {
    const appliedByExternalWeek = new Map<string, number>();
    for (const week of weeks) {
      const payload = await fetchBoxscore(week);
      for (const row of statRowsForWeek(
        payload as { schedule?: object[] },
        week,
      )) {
        if (row.appliedTotal != null) {
          appliedByExternalWeek.set(
            `${row.externalId}|${week}`,
            row.appliedTotal,
          );
        }
      }
    }
    const seenExternals = [...appliedByExternalWeek.keys()].map((k) =>
      k.slice(0, k.indexOf("|")),
    );
    const externalIds = await fetchAllRowsIn(
      seenExternals,
      (idChunk, from, to) =>
        supabase
          .from("player_external_ids")
          .select("player_id, external_id")
          .eq("provider", "espn")
          .in("external_id", idChunk)
          .order("external_id")
          .range(from, to),
    );
    const playerByExternal = new Map(
      externalIds.map((r) => [r.external_id, r.player_id]),
    );
    espnAppliedTotals = new Map();
    for (const [extWeek, applied] of appliedByExternalWeek) {
      const sep = extWeek.indexOf("|");
      const playerId = playerByExternal.get(extWeek.slice(0, sep));
      if (playerId != null) {
        espnAppliedTotals.set(`${playerId}${extWeek.slice(sep)}`, applied);
      }
    }
  }

  const computation = computeLineupPoints({
    entries,
    statLines,
    rules: rules.map(toScoringRule),
    year: season.year,
    positionByPlayer,
    nameByPlayer,
    teamEspnId,
    matchups,
    espnAppliedTotals,
  });

  if (!write) {
    // Planning mode: STOP conditions are reported in the result, not
    // thrown, so the --out JSON carries them for review.
    return { ...computation, rowsWritten: 0 };
  }

  if (computation.unknownPositions.length > 0) {
    const names = computation.unknownPositions
      .map((p) => `${p.player_name ?? "?"} (${p.player_id})`)
      .join(", ");
    throw new Error(
      `Players with UNKNOWN or missing position (position-filtered rules can't be scored): ${names}`,
    );
  }

  // Owner decision 2026-12-10: a final-week starter with no stat lines
  // scores 0 and is listed in the log — not a STOP (inactive players
  // legitimately have none). The starter-sum STOP below still stands.
  if (computation.zeroStatStarters.length > 0) {
    const list = computation.zeroStatStarters
      .map(
        (s) =>
          `${s.player_name ?? s.player_id} (week ${s.week}, team ${s.team_espn_id ?? s.team_id})`,
      )
      .join("; ");
    console.warn(
      `Starters with zero stat_lines in final weeks — scored 0, logged only: ${list}`,
    );
  }

  const badSums = computation.starterSums.filter((s) =>
    starterSumMismatch(s.ours, s.matchup_score),
  );
  if (badSums.length > 0) {
    const list = badSums
      .map(
        (s) =>
          `week ${s.week} team ${s.team_espn_id ?? s.team_id}: ours ${s.ours} vs matchup ${s.matchup_score}`,
      )
      .join("; ");
    throw new Error(
      `Starter points don't match matchup scores (>${SCORE_TOLERANCE}) — STOP, this is a scoring question: ${list}`,
    );
  }

  // Points-only writes: one .update({ points }).eq("id", ...) per row.
  // There is no insert arm — a full-row upsert could create a partial
  // row, and an RPC would need a migration (out of scope). Batches cap
  // in-flight requests.
  for (let i = 0; i < computation.rows.length; i += UPDATE_BATCH) {
    const batch = computation.rows.slice(i, i + UPDATE_BATCH);
    const results = await Promise.all(
      batch.map((r) =>
        supabase
          .from("lineup_entries")
          .update({ points: r.points })
          .eq("id", r.lineup_entry_id),
      ),
    );
    for (const { error } of results) {
      if (error) throw error;
    }
  }

  await recordEspnMismatches(supabase, season.id, computation.espnMismatches);

  return { ...computation, rowsWritten: computation.rows.length };
}

/**
 * Option A cross-check record: one data_gaps row per player-week whose
 * recomputed points differ from ESPN's appliedTotal. Deduped on
 * (scope, description) so re-runs stay idempotent.
 */
async function recordEspnMismatches(
  supabase: SupabaseClient<Database>,
  seasonId: string,
  mismatches: readonly EspnMismatch[],
): Promise<void> {
  if (mismatches.length === 0) return;
  const existing = await fetchAllRows((from, to) =>
    supabase
      .from("data_gaps")
      .select("id, description")
      .eq("scope", "roster")
      .order("id")
      .range(from, to),
  );
  const seen = new Set(existing.map((r) => r.description));
  const rows = mismatches
    .map((m) => ({
      scope: "roster",
      description:
        `Recomputed lineup points differ from ESPN appliedTotal: ` +
        `${m.player_name ?? m.player_id} (${m.player_id}), week ${m.week}, ` +
        `team ${m.team_espn_id ?? m.team_id}: ours ${m.ours} vs espn ${m.espn} (diff ${m.diff})`,
      assumption:
        "lineup_entries.points is computed from stat_lines + the season's scoring_rules " +
        "via computePoints (the one scoring function); ESPN appliedTotal is a cross-check " +
        "only, so a diff over 0.005 points at a scoring-rules or stat-mapping gap, not a " +
        "code bug in the engine.",
      season_id: seasonId,
    }))
    .filter((r) => !seen.has(r.description));
  if (rows.length === 0) return;
  const { error } = await supabase.from("data_gaps").insert(rows);
  if (error) throw error;
}
