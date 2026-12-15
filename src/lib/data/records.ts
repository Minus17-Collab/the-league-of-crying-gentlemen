/**
 * Server-only data access for the League Records feature (see
 * ROADMAP.md 3.2 / 3.5.1, schema.sql's `record_results` comment).
 *
 * The records themselves were computed and stored by
 * scripts/compute-records.mjs (mirroring src/lib/records/engine.ts);
 * this module reads `record_definitions` + `record_results` and
 * resolves franchise display names. The one exception is
 * getAllTimeLeaderboards, which ranks the top 5 behind each record at
 * BUILD time (static export, never in a page request or the browser)
 * by running engine.ts over `matchups`. Its loadTeamWeekResults copies
 * the script's game filter, a duplicate plan P5 removes when the script
 * imports this code. Scoring itself is never recomputed: it reads the
 * stored game scores.
 */

import { createClient } from "@/lib/supabase/public";
import { fetchAllRows } from "./fetchAllRows";
import { getDraftBoard, type DraftBoardPick } from "./league";
import { drafterCareers, reportCards } from "@/lib/draft/summary";
import {
  agreesWithRecord,
  allTimeLeaderboards,
  SINGLE_GAME_RECORDS,
  singleGameLeaderboards,
  type LeaderboardEntry,
  type SingleGameRecordDefinition,
  type ComputedRecordDefinition,
  COMPUTED_RECORDS,
  computedLeaderboards,
  DRAFTER_RECORDS,
  drafterLeaderboards,
} from "@/lib/records/leaderboards";
import type { TeamWeekResult } from "@/lib/records/types";
import { poolYears, seasonTotalGames, type PoolSeason, type PoolYears } from "@/lib/records/seasonPools";

export interface RecordHolderDisplay {
  franchiseId: string;
  managerName: string;
  context: Record<string, unknown>;
}

export interface RecordDefinitionSummary {
  key: string;
  title: string;
  description: string | null;
  direction: string;
}

/** One all-time record: a title/description plus every co-holder tied
 * at the record value (see "ties share the record" in the plan --
 * `holders` is never truncated to one). */
export interface AllTimeRecordEntry {
  definition: RecordDefinitionSummary;
  isPlayoff: boolean;
  value: number;
  holders: RecordHolderDisplay[];
}

/** One row of a per-season leaderboard category (every manager gets
 * an entry, not just the extreme -- see compute-records.mjs's
 * "leaderboardKeys" comment for which categories work this way). */
export interface SeasonLeaderboardRow {
  franchiseId: string;
  managerName: string;
  value: number;
  context: Record<string, unknown>;
}

export interface SeasonLeaderboard {
  definition: RecordDefinitionSummary;
  isPlayoff: boolean;
  rows: SeasonLeaderboardRow[];
}

/** A single tied-extreme record scoped to one season (e.g. that
 * season's single highest week) -- same tie semantics as
 * AllTimeRecordEntry, just season-scoped. */
export interface SeasonRecordEntry {
  definition: RecordDefinitionSummary;
  isPlayoff: boolean;
  value: number;
  holders: RecordHolderDisplay[];
}

/** Years with a dedicated /records/[year] page and per-season
 * leaderboards -- i.e. every non-excluded season whose regular season is
 * final. A season qualifies when it is locked or when every matchup through
 * `regular_weeks` is final with both scores present; its playoff games still
 * count only once the season is locked. The exclusion flag is for season 1,
 * 2023 (materially different scoring rules and team count; owner decision
 * 2026-12-08, see data/history/SUMMARY.md). An in-progress season has no
 * season-total/streak/luck numbers to show yet, so it gets no per-season
 * page -- but it DOES still contribute its already-played weeks to the
 * all-time single-week high/low categories on the Hall of Fame page; see
 * getAllTimeRecords, which has no season filtering of its own and just
 * reflects whatever compute-records.mjs wrote. */

/** Every regular-complete season year with a per-season page, newest first. */
export async function getIncludedSeasonYears(): Promise<number[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("seasons")
    .select("id, year, is_locked, exclude_from_alltime, regular_weeks")
    .order("year", { ascending: false });
  if (error) throw error;
  const eligible = (data ?? []).filter((s) => !s.exclude_from_alltime);
  const years = await loadPoolYears(eligible);
  return eligible.filter((s) => years.regularCompleteYears.has(s.year)).map((s) => s.year);
}

/** Some context blobs carry an `opponentFranchiseId` (single-week
 * records) -- add the resolved manager name alongside it so the page
 * never needs a second round trip just to label an opponent. */
function enrichContext(
  context: Record<string, unknown>,
  franchiseNames: Map<string, string>,
): Record<string, unknown> {
  const opponentFranchiseId = context.opponentFranchiseId;
  if (typeof opponentFranchiseId === "string") {
    return { ...context, opponentManagerName: franchiseNames.get(opponentFranchiseId) ?? "Unknown" };
  }
  return context;
}

async function getFranchiseNames(): Promise<Map<string, string>> {
  const supabase = createClient();
  const { data, error } = await supabase.from("franchises").select("id, display_name");
  if (error) throw error;
  return new Map((data ?? []).map((f) => [f.id, f.display_name]));
}

async function getDefinitions(): Promise<
  Map<string, { id: string } & RecordDefinitionSummary>
> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("record_definitions")
    .select("id, key, title, description, direction");
  if (error) throw error;
  return new Map((data ?? []).map((d) => [d.key, d]));
}

const ALL_TIME_KEYS = [
  "alltime_highest_scoring_season",
  "alltime_highest_scoring_playoff_run",
  "alltime_lowest_scoring_season",
  "alltime_highest_single_week_regular",
  "alltime_highest_single_week_playoff",
  "alltime_lowest_single_week_regular",
  "alltime_lowest_single_week_playoff",
  "alltime_best_avg_margin_of_victory",
  "alltime_worst_avg_margin_of_defeat",
  "alltime_longest_win_streak",
  "alltime_longest_losing_streak",
  "alltime_unluckiest_season",
  "alltime_luckiest_season",
  "alltime_toughest_schedule",
  "alltime_easiest_schedule",
  "alltime_most_regular_season_wins",
  "alltime_most_regular_season_losses",
  "alltime_best_win_percentage",
];

/** Every all-time record, in the fixed display order above. Empty
 * `holders` (no rows yet computed) are still returned so the page can
 * show "not yet computed" rather than silently omitting a category. */
export async function getAllTimeRecords(): Promise<AllTimeRecordEntry[]> {
  const [definitions, franchiseNames] = await Promise.all([getDefinitions(), getFranchiseNames()]);

  const definitionIds = ALL_TIME_KEYS.map((k) => definitions.get(k)?.id).filter(
    (id): id is string => id != null,
  );

  const supabase = createClient();
  const { data: results, error } = await supabase
    .from("record_results")
    .select("record_definition_id, is_playoff, value, franchise_id, context")
    .eq("scope", "alltime")
    .in("record_definition_id", definitionIds.length > 0 ? definitionIds : [""]);
  if (error) throw error;

  return ALL_TIME_KEYS.map((key) => {
    const definition = definitions.get(key);
    if (!definition) {
      return null;
    }
    const rows = (results ?? []).filter((r) => r.record_definition_id === definition.id);
    const value = rows[0]?.value ?? 0;
    const holders: RecordHolderDisplay[] = rows.map((r) => ({
      franchiseId: r.franchise_id,
      managerName: franchiseNames.get(r.franchise_id) ?? "Unknown",
      context: enrichContext((r.context as Record<string, unknown>) ?? {}, franchiseNames),
    }));
    return {
      definition: {
        key: definition.key,
        title: definition.title,
        description: definition.description,
        direction: definition.direction,
      },
      isPlayoff: rows[0]?.is_playoff ?? false,
      value,
      holders,
    };
  }).filter((entry): entry is AllTimeRecordEntry => entry !== null);
}

const SEASON_LEADERBOARD_KEYS = [
  "season_total_points",
  "season_avg_margin_of_victory",
  "season_avg_margin_of_defeat",
  "season_longest_win_streak",
  "season_longest_losing_streak",
  "season_luck_score",
];

const SEASON_EXTREME_KEYS = ["season_high_score", "season_low_score"];

export interface SeasonRecordsResult {
  leaderboards: SeasonLeaderboard[];
  extremes: SeasonRecordEntry[];
}

/** Every per-season record for one year: full per-manager
 * leaderboards for the "by manager" categories, plus the tied
 * high/low single-week extremes (regular season and playoffs
 * separate -- see compute-records.mjs). */
export async function getSeasonRecords(year: number): Promise<SeasonRecordsResult> {
  const [definitions, franchiseNames] = await Promise.all([getDefinitions(), getFranchiseNames()]);

  const wantedKeys = [...SEASON_LEADERBOARD_KEYS, ...SEASON_EXTREME_KEYS];
  const definitionIds = wantedKeys.map((k) => definitions.get(k)?.id).filter((id): id is string => id != null);

  const supabase = createClient();
  const { data: results, error } = await supabase
    .from("record_results")
    .select("record_definition_id, is_playoff, value, franchise_id, context")
    .eq("scope", "season")
    .eq("season_year", year)
    .in("record_definition_id", definitionIds.length > 0 ? definitionIds : [""]);
  if (error) throw error;

  const rowsForKey = (key: string) => {
    const definition = definitions.get(key);
    if (!definition) return [];
    return (results ?? []).filter((r) => r.record_definition_id === definition.id);
  };

  const leaderboards: SeasonLeaderboard[] = SEASON_LEADERBOARD_KEYS.map((key) => {
    const definition = definitions.get(key);
    if (!definition) return null;
    const rows = rowsForKey(key);
    const sorted = [...rows].sort((a, b) => (definition.direction === "asc" ? a.value - b.value : b.value - a.value));
    return {
      definition: {
        key: definition.key,
        title: definition.title,
        description: definition.description,
        direction: definition.direction,
      },
      isPlayoff: false,
      rows: sorted.map((r) => ({
        franchiseId: r.franchise_id,
        managerName: franchiseNames.get(r.franchise_id) ?? "Unknown",
        value: r.value,
        context: enrichContext((r.context as Record<string, unknown>) ?? {}, franchiseNames),
      })),
    };
  }).filter((lb): lb is SeasonLeaderboard => lb !== null);

  const extremes: SeasonRecordEntry[] = [];
  for (const key of SEASON_EXTREME_KEYS) {
    const definition = definitions.get(key);
    if (!definition) continue;
    const rows = rowsForKey(key);
    for (const isPlayoff of [false, true]) {
      const scoped = rows.filter((r) => r.is_playoff === isPlayoff);
      if (scoped.length === 0) continue;
      extremes.push({
        definition: {
          key: definition.key,
          title: definition.title,
          description: definition.description,
          direction: definition.direction,
        },
        isPlayoff,
        value: scoped[0].value,
        holders: scoped.map((r) => ({
          franchiseId: r.franchise_id,
          managerName: franchiseNames.get(r.franchise_id) ?? "Unknown",
          context: enrichContext((r.context as Record<string, unknown>) ?? {}, franchiseNames),
        })),
      });
    }
  }

  return { leaderboards, extremes };
}

export interface LeaderboardRowDisplay extends LeaderboardEntry {
  managerName: string;
}

/** Load the shared regular-complete/locked season pools. Only unlocked
 * seasons need their matchups read: a locked season is already complete by
 * definition, so no query runs at all once every included season is locked. */
export async function loadPoolYears(seasons: PoolSeason[]): Promise<PoolYears> {
  const unlocked = seasons.filter((s) => !s.is_locked);
  if (unlocked.length === 0) return poolYears(seasons, []);
  const supabase = createClient();
  const seasonIds = unlocked.map((s) => s.id);
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from("matchups")
      .select("season_id, week, is_final, home_score, away_score")
      .in("season_id", seasonIds)
      .order("id")
      .range(from, to),
  );
  return poolYears(seasons, rows);
}

/**
 * Builds TeamWeekResult[] for the given seasons, the same way
 * scripts/compute-records.mjs's loadTeamWeekResults does: winners-bracket
 * playoff games only (consolation games dropped) and final games only
 * (ESPN shows an unplayed week as 0-0). Read-only; plan P5 will make the
 * script share this.
 */
export async function loadTeamWeekResults(seasons: { id: string; year: number }[]): Promise<TeamWeekResult[]> {
  if (seasons.length === 0) return [];
  const supabase = createClient();
  const seasonIds = seasons.map((s) => s.id);
  const yearBySeasonId = new Map(seasons.map((s) => [s.id, s.year]));

  const [{ data: teams, error: teamsErr }, matchups] = await Promise.all([
    supabase.from("teams").select("id, season_id, franchise_id").in("season_id", seasonIds),
    fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select("season_id, week, home_team_id, away_team_id, home_score, away_score, is_playoff, playoff_bracket, is_final")
        .in("season_id", seasonIds)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (teamsErr) throw teamsErr;
  const franchiseByTeamId = new Map((teams ?? []).map((t) => [t.id, t.franchise_id]));

  const out: TeamWeekResult[] = [];
  for (const m of matchups) {
    if (m.is_playoff && m.playoff_bracket !== "winners") continue;
    if (!m.is_final || m.home_score == null || m.away_score == null) continue;
    const home = franchiseByTeamId.get(m.home_team_id);
    const away = m.away_team_id ? franchiseByTeamId.get(m.away_team_id) : undefined;
    const seasonYear = yearBySeasonId.get(m.season_id);
    if (!home || !away || seasonYear == null) continue;
    out.push({ franchiseId: home, seasonYear, week: m.week, points: m.home_score, opponentFranchiseId: away, opponentPoints: m.away_score, isPlayoff: m.is_playoff });
    out.push({ franchiseId: away, seasonYear, week: m.week, points: m.away_score, opponentFranchiseId: home, opponentPoints: m.home_score, isPlayoff: m.is_playoff });
  }
  return out;
}

/**
 * Top-5 leaderboard for each all-time record, keyed by record key. A
 * leaderboard is left out when its #1 doesn't match the stored record
 * (same value and holders), so the page never shows a top 5 that
 * contradicts the record above it; that would mean the stored records
 * are stale or the two loaders disagree, and the build logs a warning.
 */
export async function getAllTimeLeaderboards(
  records: AllTimeRecordEntry[],
): Promise<Map<string, LeaderboardRowDisplay[]>> {
  const supabase = createClient();
  const [{ data: seasons, error }, franchiseNames] = await Promise.all([
    supabase.from("seasons").select("id, year, is_locked, exclude_from_alltime, regular_weeks"),
    getFranchiseNames(),
  ]);
  if (error) throw error;
  const weeklyEligible = (seasons ?? []).filter((s) => !s.exclude_from_alltime);

  const weeklyGames = await loadTeamWeekResults(weeklyEligible);
  const completedGames = seasonTotalGames(weeklyGames, await loadPoolYears(weeklyEligible));
  const boards = allTimeLeaderboards(completedGames, weeklyGames);

  const out = new Map<string, LeaderboardRowDisplay[]>();
  for (const record of records) {
    const board = boards.get(record.definition.key);
    if (!board) continue;
    if (!agreesWithRecord(board, record.value, record.holders.map((h) => h.franchiseId))) {
      console.warn(`[records] top-5 for ${record.definition.key} disagrees with the stored record; hiding it`);
      continue;
    }
    out.set(
      record.definition.key,
      board.map((e) => ({
        ...e,
        managerName: franchiseNames.get(e.franchiseId) ?? "Unknown",
        context: enrichContext(e.context, franchiseNames),
      })),
    );
  }
  return out;
}

export interface SingleGameRecordEntry {
  definition: SingleGameRecordDefinition;
  value: number;
  holders: RecordHolderDisplay[];
  leaderboard: LeaderboardRowDisplay[];
}

/**
 * One-game records (biggest blowout, heartbreak loss, ...) ranked at
 * build time from regular-season scores, same seasons as the single-week
 * records: every season not flagged `exclude_from_alltime`, including
 * finished weeks of a season in progress. Holders are the rank-1 rows,
 * so ties share the record.
 */
export async function getSingleGameRecords(): Promise<SingleGameRecordEntry[]> {
  const supabase = createClient();
  const [{ data: seasons, error }, franchiseNames] = await Promise.all([
    supabase.from("seasons").select("id, year, exclude_from_alltime"),
    getFranchiseNames(),
  ]);
  if (error) throw error;
  const eligible = (seasons ?? []).filter((s) => !s.exclude_from_alltime);
  const boards = singleGameLeaderboards(await loadTeamWeekResults(eligible));

  return SINGLE_GAME_RECORDS.map((definition) => toComputedEntry(definition, boards.get(definition.key) ?? [], franchiseNames));
}

/** A build-time ranked board shaped for a record card: holders are the
 * rank-1 rows, so ties share the record. */
function toComputedEntry<D>(
  definition: D,
  entries: LeaderboardEntry[],
  franchiseNames: Map<string, string>,
): { definition: D; value: number; holders: RecordHolderDisplay[]; leaderboard: LeaderboardRowDisplay[] } {
  const board = entries.map((e) => ({
    ...e,
    managerName: franchiseNames.get(e.franchiseId) ?? "Unknown",
    context: enrichContext(e.context, franchiseNames),
  }));
  const top = board.filter((e) => e.rank === 1);
  return {
    definition,
    value: top[0]?.value ?? 0,
    holders: top.map((e) => ({ franchiseId: e.franchiseId, managerName: e.managerName, context: e.context })),
    leaderboard: board,
  };
}

export interface ComputedRecordEntry {
  definition: ComputedRecordDefinition;
  value: number;
  holders: RecordHolderDisplay[];
  leaderboard: LeaderboardRowDisplay[];
}

/**
 * Career points, worst win percentage and lowest playoff run: ranked at
 * build time from non-excluded seasons (see `seasons.exclude_from_alltime`)
 * through the shared season-total pool: regular-season games count once
 * their season is regular-complete, playoff games once it is locked. They
 * have no record_results row.
 */
export async function getComputedRecords(): Promise<ComputedRecordEntry[]> {
  const supabase = createClient();
  const [{ data: seasons, error }, franchiseNames] = await Promise.all([
    supabase.from("seasons").select("id, year, is_locked, exclude_from_alltime, regular_weeks"),
    getFranchiseNames(),
  ]);
  if (error) throw error;
  const eligible = (seasons ?? []).filter((s) => !s.exclude_from_alltime);
  const pool = seasonTotalGames(await loadTeamWeekResults(eligible), await loadPoolYears(eligible));
  const boards = computedLeaderboards(pool);
  return COMPUTED_RECORDS.map((definition) => toComputedEntry(definition, boards.get(definition.key) ?? [], franchiseNames));
}

/**
 * Best and worst drafter: the mean of each manager's yearly curved
 * report-card percentile, over the same seasons as the career records
 * (locked, not `exclude_from_alltime`). Ranked at build time from the
 * stored draft grades through `getDraftBoard`; no record_results row.
 */
export async function getDrafterRecords(): Promise<ComputedRecordEntry[]> {
  const supabase = createClient();
  const [{ data: seasons, error }, franchiseNames, board] = await Promise.all([
    supabase.from("seasons").select("id, year, is_locked, exclude_from_alltime"),
    getFranchiseNames(),
    getDraftBoard(),
  ]);
  if (error) throw error;
  const eligibleYears = new Set(
    (seasons ?? []).filter((s) => s.is_locked && !s.exclude_from_alltime).map((s) => s.year),
  );

  const picksByYear = new Map<number, DraftBoardPick[]>();
  for (const p of board) {
    if (!eligibleYears.has(p.year)) continue;
    const picks = picksByYear.get(p.year) ?? [];
    picks.push(p);
    picksByYear.set(p.year, picks);
  }
  const seasonCards = [...picksByYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, picks]) => ({ year, cards: reportCards(picks) }));
  const boards = drafterLeaderboards(drafterCareers(seasonCards));
  return DRAFTER_RECORDS.map((definition) =>
    toComputedEntry(definition, boards.get(definition.key) ?? [], franchiseNames),
  );
}
