/**
 * Server-only data access for the public site, backed by Supabase.
 *
 * Uses the anon client (respects RLS) since every table read here has a
 * public-read policy (see supabase/migrations/20260101000008_rls.sql).
 * Only call these from Server Components or Route Handlers, never from
 * "use client" components (see AGENTS.md "Data fetching in Server
 * Components or Route Handlers, never useEffect").
 *
 * Do NOT add scoring computation here — this only ever displays values
 * already stored (`points_for`, `wins`, `scoring_rules.points_per_unit`,
 * etc.), per AGENTS.md "Scoring is data, never code". The one true
 * scoring function is lib/scoring/engine.ts.
 */

import { createClient } from "@/lib/supabase/public";
import { fetchAllRows, fetchAllRowsIn } from "./fetchAllRows";
import { careerTotals, isWinnersBracketWin, pickFavorites, type CareerTotals } from "@/lib/managers/summary";
import { currentWeek, playoffRoundLabel, playoffTagsMissing, seasonPhase, weekStatus } from "@/lib/home/thisSeason";
import { undraftedGems, type GemEntry, type UndraftedGems } from "@/lib/draft/summary";
import {
  benchPoints,
  lowestScore,
  orderMatchups,
  recordAfterWeek,
  topStarter,
  type RecapLineupEntry,
  type RecapRecord,
  type RecapSeasonGame,
} from "@/lib/recap/summary";

export interface Manager {
  franchiseId: string;
  name: string;
  seasonsActive: number[];
  inferredRetiredAfterSeason: number | null;
  /** All-season record, title count and best finish (from `teams`). */
  career: CareerTotals;
}

export interface TeamSeasonRecord {
  teamId: string;
  franchiseId: string;
  name: string;
  abbreviation: string | null;
  managerName: string;
  playoffSeed: number | null;
  finalRank: number | null;
  pointsFor: number;
  pointsAgainst: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface SeasonChampion {
  year: number;
  franchiseId: string;
  managerName: string;
  teamName: string;
}

export interface SeasonFormat {
  teamCount: number;
  matchupPeriodCount: number;
  playoffTeamCount: number;
  divisions: { name: string; size: number }[];
  playoffMatchupPeriodLength: number | null;
  draftType: string | null;
  keeperCount: number | null;
}

export interface ManagerTopScorer {
  playerId: string;
  name: string;
  position: string;
  totalPoints: number;
  seasons: number[];
}

export interface ManagerDraftPick {
  playerId: string | null;
  playerName: string | null;
  year: number;
  round: number;
  overallPick: number;
  seasonPoints: number | null;
  voe: number | null;
  regradeGrade: string | null;
  adpAtPick: number | null;
  reachValue: number | null;
  draftNightGrade: string | null;
}

export interface ManagerDetail {
  franchiseId: string;
  name: string;
  seasonsActive: number[];
  status: "active" | "retired";
  retiredAfterSeason: number | null;
  careerRecord: { wins: number; losses: number; ties: number };
  averageFinalRank: number | null;
  bestFinish: number | null;
  worstFinish: number | null;
  championships: number;
  playoffAppearances: number;
  playoffWins: number;
  uniquePlayersRostered: number;
  strongestPosition: { position: string; totalPoints: number } | null;
  numberOneOverallPicks: number;
  topScorers: ManagerTopScorer[];
  bestDraftPicks: ManagerDraftPick[];
  worstDraftPicks: ManagerDraftPick[];
  /** Every player tied for the most starts (usually one). */
  favoritePlayers: Array<{ playerId: string; name: string; position: string; starts: number; seasons: number[] }>;
  rivalries: ManagerRivalry[];
  seasonTrend: ManagerSeasonPoint[];
}

export interface ManagerSeasonPoint {
  year: number;
  pointsFor: number;
  finalRank: number | null;
}

export interface ManagerRivalry {
  opponentFranchiseId: string;
  opponentName: string;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  games: number;
}

async function getSeasonId(year: number): Promise<string | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("seasons")
    .select("id")
    .eq("year", year)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/**
 * When ESPN data was last successfully synced (see
 * supabase/migrations/20260101000012_sync_status_public_view.sql, which
 * exposes only this one aggregate from the otherwise authenticated-only
 * `sync_runs` table). Returns null if the view isn't reachable yet (e.g.
 * the migration hasn't been applied to this environment) or no
 * successful sync has ever run — callers should fall back to build time
 * in that case rather than fail the page.
 */
export async function getLastSuccessfulSyncAt(): Promise<Date | null> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("public_sync_status")
      .select("last_successful_sync_at")
      .maybeSingle();
    if (error || !data?.last_successful_sync_at) return null;
    return new Date(data.last_successful_sync_at);
  } catch {
    return null;
  }
}

/** Every season year that has teams to show, newest first. A season row
 * created at lock time (lock-season.ts --confirm, P4c) sits unlocked
 * with zero teams until the commissioner renews the league on ESPN and
 * a sync fills them in — with no teams it has no standings, bracket or
 * recaps to render, so it's filtered out here once rather than in each
 * caller: the /history index, the /history/[year] and /recap/[year]
 * static params, and the SeasonHeader prev/next pager all read this
 * list. */
export async function getSeasons(): Promise<number[]> {
  const supabase = createClient();
  const [{ data: seasons, error: seasonsErr }, { data: teams, error: teamsErr }] =
    await Promise.all([
      supabase.from("seasons").select("id, year").order("year", { ascending: false }),
      supabase.from("teams").select("season_id"),
    ]);
  if (seasonsErr) throw seasonsErr;
  if (teamsErr) throw teamsErr;
  const seasonsWithTeams = new Set((teams ?? []).map((t) => t.season_id));
  return (seasons ?? [])
    .filter((s) => seasonsWithTeams.has(s.id))
    .map((s) => s.year);
}

/** The newest season whose `is_locked` flag is true, i.e. the newest
 * season that has actually finished. Used anywhere the site shows
 * "final standings"/"top finishers" framing, which is meaningless for
 * the current in-progress season (see the home page's "20XX top
 * finishers" section, which must not show a live, still-changing
 * season). Falls back to `null` if no season has been locked yet. */
export async function getMostRecentCompletedSeason(): Promise<number | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("seasons")
    .select("year")
    .eq("is_locked", true)
    .order("year", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.year ?? null;
}

export interface CurrentSeasonMatchup {
  homeTeamId: string;
  awayTeamId: string;
  homeFranchiseId: string;
  awayFranchiseId: string;
  homeManager: string;
  awayManager: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  isFinal: boolean;
}

export interface CurrentSeasonSnapshot {
  year: number;
  /** The featured week (see `currentWeek` in lib/home/thisSeason). */
  week: number;
  /** Whether the featured week is a playoff week (past regular_weeks). */
  status: "regular" | "playoffs";
  /** "Playoffs, round 1" / "Semifinals" / "Championship"; null in-season. */
  roundLabel: string | null;
  regularWeeks: number;
  playoffTeams: number;
  /** The featured week's games: all of them in the regular season,
   * winners-bracket games only in playoff weeks -- or all of them again
   * when `playoffTagsMissing` is set. */
  matchups: CurrentSeasonMatchup[];
  /** H1b: the featured week is a playoff week whose games have no
   * `playoff_bracket` tag yet (see `playoffTagsMissing` in
   * lib/home/thisSeason). The home page then renders the week like the
   * regular season. */
  playoffTagsMissing: boolean;
  /** Live-order standings (see `sortStandings` in lib/home/thisSeason). */
  standings: TeamSeasonRecord[];
  /** Every winners-bracket game so far (alive/eliminated lists); empty
   * during the regular season. */
  winnersBracket: PlayoffMatchup[];
  /** The week the Card A recap link should open: the featured week once
   * it is all final, else the previous week when that one is final. */
  recapWeek: number | null;
  /** Last successful ESPN sync; callers fall back to build time. */
  lastSyncAt: Date | null;
}

/** Everything the home page's "This season" section needs for the newest
 * season, or null when the section should not render at all: no season
 * rows, the newest season is locked, or it is a placeholder row with no
 * teams/matchups yet (the row created for the next year at lock time,
 * P4c). Read-only; reuses getStandings / getPlayoffBracket /
 * getLastSuccessfulSyncAt. */
export async function getCurrentSeasonSnapshot(): Promise<CurrentSeasonSnapshot | null> {
  const supabase = createClient();
  const { data: season, error: seasonErr } = await supabase
    .from("seasons")
    .select("id, year, is_locked, regular_weeks, playoff_teams")
    .order("year", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (seasonErr) throw seasonErr;
  if (!season) return null;

  // A season holds ~5 matchups x 17 weeks per 10 teams -- far under the
  // 1,000-row cap, so no fetchAllRows needed here (I-02).
  const [{ data: teams, error: teamsErr }, { data: matchups, error: matchupsErr }] =
    await Promise.all([
      supabase.from("teams").select("id, franchise_id, name").eq("season_id", season.id),
      supabase
        .from("matchups")
        .select(
          "week, home_team_id, away_team_id, home_score, away_score, is_final, playoff_bracket",
        )
        .eq("season_id", season.id)
        .order("week")
        .order("id"),
    ]);
  if (teamsErr) throw teamsErr;
  if (matchupsErr) throw matchupsErr;

  if (
    seasonPhase({
      isLocked: season.is_locked,
      teamCount: (teams ?? []).length,
      matchupCount: (matchups ?? []).length,
    }) === "off"
  ) {
    return null;
  }

  const week = currentWeek(
    (matchups ?? []).map((m) => ({ week: m.week, isFinal: m.is_final })),
  );
  if (week == null) return null;

  const franchiseIds = [...new Set((teams ?? []).map((t) => t.franchise_id))];
  const { data: franchises, error: franchisesErr } = await supabase
    .from("franchises")
    .select("id, display_name")
    .in("id", franchiseIds.length > 0 ? franchiseIds : [""]);
  if (franchisesErr) throw franchisesErr;
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const teamById = new Map((teams ?? []).map((t) => [t.id, t]));

  const roundLabel = playoffRoundLabel(week, season.regular_weeks, season.playoff_teams);
  const status: CurrentSeasonSnapshot["status"] = roundLabel == null ? "regular" : "playoffs";

  // H1b: a playoff week whose games all lack a bracket tag falls back to
  // showing every game, like a regular week, instead of an empty
  // winners-bracket list.
  const tagsMissing = playoffTagsMissing(
    (matchups ?? [])
      .filter((m) => m.week === week)
      .map((m) => ({ playoffBracket: m.playoff_bracket })),
    week,
    season.regular_weeks,
  );

  const weekMatchups: CurrentSeasonMatchup[] = (matchups ?? [])
    .filter(
      (m) =>
        m.week === week &&
        (status === "regular" || tagsMissing || m.playoff_bracket === "winners"),
    )
    .map((m) => {
      const home = teamById.get(m.home_team_id);
      const away = teamById.get(m.away_team_id);
      if (!home || !away) return null;
      return {
        homeTeamId: home.id,
        awayTeamId: away.id,
        homeFranchiseId: home.franchise_id,
        awayFranchiseId: away.franchise_id,
        homeManager: nameByFranchiseId.get(home.franchise_id) ?? "Unknown",
        awayManager: nameByFranchiseId.get(away.franchise_id) ?? "Unknown",
        homeTeam: home.name,
        awayTeam: away.name,
        homeScore: m.home_score,
        awayScore: m.away_score,
        isFinal: m.is_final,
      };
    })
    .filter((m): m is CurrentSeasonMatchup => m !== null);

  // Recap link: the featured week once it is all final, otherwise the
  // previous week when that one is final (e.g. "Week 13 recap" while
  // week 14 is live).
  const scoresOf = (w: number) =>
    (matchups ?? [])
      .filter((m) => m.week === w)
      .map((m) => ({ homeScore: m.home_score, awayScore: m.away_score, isFinal: m.is_final }));
  const prevWeekRows = scoresOf(week - 1);
  const recapWeek =
    weekStatus(scoresOf(week)) === "final"
      ? week
      : prevWeekRows.length > 0 && weekStatus(prevWeekRows) === "final"
        ? week - 1
        : null;

  const [standings, bracket, lastSyncAt] = await Promise.all([
    getStandings(season.year),
    getPlayoffBracket(season.year),
    getLastSuccessfulSyncAt(),
  ]);

  return {
    year: season.year,
    week,
    status,
    roundLabel,
    regularWeeks: season.regular_weeks,
    playoffTeams: season.playoff_teams,
    matchups: weekMatchups,
    playoffTagsMissing: tagsMissing,
    standings,
    winnersBracket: status === "playoffs" ? bracket.winners : [],
    recapWeek,
    lastSyncAt,
  };
}

export async function getManagers(): Promise<Manager[]> {
  const supabase = createClient();
  const [franchisesRes, teamsRes, seasonsRes] = await Promise.all([
    supabase.from("franchises").select("id, display_name, retired_season"),
    supabase.from("teams").select("franchise_id, season_id, wins, losses, ties, final_rank"),
    supabase.from("seasons").select("id, year"),
  ]);
  if (franchisesRes.error) throw franchisesRes.error;
  if (teamsRes.error) throw teamsRes.error;
  if (seasonsRes.error) throw seasonsRes.error;

  const yearBySeasonId = new Map((seasonsRes.data ?? []).map((s) => [s.id, s.year]));
  const seasonsByFranchise = new Map<string, Set<number>>();
  const teamsByFranchise = new Map<string, NonNullable<typeof teamsRes.data>>();
  for (const t of teamsRes.data ?? []) {
    teamsByFranchise.set(t.franchise_id, [...(teamsByFranchise.get(t.franchise_id) ?? []), t]);
    const year = yearBySeasonId.get(t.season_id);
    if (year === undefined) continue;
    const set = seasonsByFranchise.get(t.franchise_id) ?? new Set<number>();
    set.add(year);
    seasonsByFranchise.set(t.franchise_id, set);
  }

  return (franchisesRes.data ?? [])
    .map((f) => ({
      franchiseId: f.id,
      name: f.display_name,
      seasonsActive: [...(seasonsByFranchise.get(f.id) ?? [])].sort((a, b) => a - b),
      inferredRetiredAfterSeason: f.retired_season,
      career: careerTotals(teamsByFranchise.get(f.id) ?? []),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** League-average regular-season points-for per year, for the manager
 * season-trend chart's reference line. Reads only stored `points_for`. */
export async function getLeagueAveragePointsForBySeason(
  years: number[],
): Promise<Map<number, number>> {
  const supabase = createClient();
  const { data: seasons, error: seasonsErr } = await supabase
    .from("seasons")
    .select("id, year")
    .in("year", years.length > 0 ? years : [-1]);
  if (seasonsErr) throw seasonsErr;
  const seasonIds = (seasons ?? []).map((s) => s.id);
  const yearBySeasonId = new Map((seasons ?? []).map((s) => [s.id, s.year]));

  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("season_id, points_for")
    .in("season_id", seasonIds.length > 0 ? seasonIds : [""]);
  if (teamsErr) throw teamsErr;

  const sumBySeasonId = new Map<string, { sum: number; count: number }>();
  for (const t of teams ?? []) {
    const acc = sumBySeasonId.get(t.season_id) ?? { sum: 0, count: 0 };
    acc.sum += t.points_for ?? 0;
    acc.count += 1;
    sumBySeasonId.set(t.season_id, acc);
  }

  const result = new Map<number, number>();
  for (const [seasonId, { sum, count }] of sumBySeasonId) {
    const year = yearBySeasonId.get(seasonId);
    if (year != null && count > 0) result.set(year, sum / count);
  }
  return result;
}

export async function getStandings(year: number): Promise<TeamSeasonRecord[]> {
  const seasonId = await getSeasonId(year);
  if (!seasonId) return [];

  const supabase = createClient();
  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select(
      "id, franchise_id, name, abbreviation, playoff_seed, final_rank, points_for, points_against, wins, losses, ties",
    )
    .eq("season_id", seasonId);
  if (teamsErr) throw teamsErr;

  const franchiseIds = [...new Set((teams ?? []).map((t) => t.franchise_id))];
  const { data: franchises, error: franchiseErr } = await supabase
    .from("franchises")
    .select("id, display_name")
    .in("id", franchiseIds.length > 0 ? franchiseIds : [""]);
  if (franchiseErr) throw franchiseErr;
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));

  return (teams ?? [])
    .map((t) => ({
      teamId: t.id,
      franchiseId: t.franchise_id,
      name: t.name,
      abbreviation: t.abbreviation,
      managerName: nameByFranchiseId.get(t.franchise_id) ?? "Unknown",
      playoffSeed: t.playoff_seed,
      finalRank: t.final_rank,
      pointsFor: t.points_for ?? 0,
      pointsAgainst: t.points_against ?? 0,
      wins: t.wins ?? 0,
      losses: t.losses ?? 0,
      ties: t.ties,
    }))
    .sort((a, b) => (a.finalRank ?? Number.MAX_SAFE_INTEGER) - (b.finalRank ?? Number.MAX_SAFE_INTEGER));
}

export interface PlayoffBracketTeam {
  teamId: string;
  franchiseId: string;
  name: string;
  managerName: string;
  seed: number | null;
  score: number | null;
}

export interface PlayoffMatchup {
  week: number;
  isChampionship: boolean;
  isFinal: boolean;
  home: PlayoffBracketTeam | null;
  away: PlayoffBracketTeam | null;
}

export interface PlayoffBracketResult {
  /** The real championship chase (ESPN's "Winners Bracket"), every round. */
  winners: PlayoffMatchup[];
  /**
   * The bottom-standings "Losers Consolation Ladder" — non-playoff teams
   * playing out placement. Only the first playoff week's games are
   * returned; later weeks just replay the same pairing for tiebreak
   * purposes and aren't worth a full bracket display.
   */
  consolation: PlayoffMatchup[];
  /**
   * The "Winners Consolation Ladder" — the 3rd/5th/7th place games
   * between playoff teams that lost their first winners-bracket game.
   */
  winnersConsolation: PlayoffMatchup[];
}

/**
 * A season's playoff bracket(s), split by ESPN's `matchups.playoff_bracket`
 * tier (see supabase/migrations/20260101000010_playoff_bracket.sql) —
 * winners bracket, losers consolation, and winners consolation.
 * Reads only already-stored matchup rows, no scoring computation.
 */
export async function getPlayoffBracket(year: number): Promise<PlayoffBracketResult> {
  const seasonId = await getSeasonId(year);
  if (!seasonId) return { winners: [], consolation: [], winnersConsolation: [] };

  const supabase = createClient();
  const { data: matchups, error: matchupsErr } = await supabase
    .from("matchups")
    .select(
      "week, home_team_id, away_team_id, home_score, away_score, is_championship, is_final, playoff_bracket",
    )
    .eq("season_id", seasonId)
    .in("playoff_bracket", ["winners", "losers_consolation", "winners_consolation"])
    .order("week", { ascending: true });
  if (matchupsErr) throw matchupsErr;
  if (!matchups || matchups.length === 0) return { winners: [], consolation: [], winnersConsolation: [] };

  const teamIds = [
    ...new Set(matchups.flatMap((m) => [m.home_team_id, m.away_team_id])),
  ];
  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("id, franchise_id, name, playoff_seed")
    .in("id", teamIds.length > 0 ? teamIds : [""]);
  if (teamsErr) throw teamsErr;

  const franchiseIds = [...new Set((teams ?? []).map((t) => t.franchise_id))];
  const { data: franchises, error: franchiseErr } = await supabase
    .from("franchises")
    .select("id, display_name")
    .in("id", franchiseIds.length > 0 ? franchiseIds : [""]);
  if (franchiseErr) throw franchiseErr;
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));

  const teamById = new Map(
    (teams ?? []).map((t) => [
      t.id,
      {
        teamId: t.id,
        franchiseId: t.franchise_id,
        name: t.name,
        managerName: nameByFranchiseId.get(t.franchise_id) ?? "Unknown",
        seed: t.playoff_seed,
      },
    ]),
  );

  const toPlayoffMatchup = (m: (typeof matchups)[number]): PlayoffMatchup => {
    const home = teamById.get(m.home_team_id);
    const away = teamById.get(m.away_team_id);
    return {
      week: m.week,
      isChampionship: m.is_championship,
      isFinal: m.is_final,
      home: home ? { ...home, score: m.home_score } : null,
      away: away ? { ...away, score: m.away_score } : null,
    };
  };

  const winners = matchups.filter((m) => m.playoff_bracket === "winners").map(toPlayoffMatchup);

  const consolationMatchups = matchups.filter((m) => m.playoff_bracket === "losers_consolation");
  const firstConsolationWeek = Math.min(...consolationMatchups.map((m) => m.week));
  const consolation = consolationMatchups
    .filter((m) => m.week === firstConsolationWeek)
    .map(toPlayoffMatchup);

  const winnersConsolationMatchups = matchups.filter((m) => m.playoff_bracket === "winners_consolation");
  const winnersConsolation = winnersConsolationMatchups.map(toPlayoffMatchup);

  return { winners, consolation, winnersConsolation };
}

/**
 * The season-by-season champion (the team with `final_rank = 1`), newest
 * season first. Reads only already-stored `final_rank` values — see
 * AGENTS.md "Scoring is data, never code".
 */
export async function getChampions(): Promise<SeasonChampion[]> {
  const supabase = createClient();

  const [{ data: teams, error: teamsErr }, { data: seasons, error: seasonsErr }] =
    await Promise.all([
      supabase
        .from("teams")
        .select("franchise_id, season_id, name")
        .eq("final_rank", 1),
      supabase.from("seasons").select("id, year"),
    ]);
  if (teamsErr) throw teamsErr;
  if (seasonsErr) throw seasonsErr;

  const yearBySeasonId = new Map((seasons ?? []).map((s) => [s.id, s.year]));

  const franchiseIds = [...new Set((teams ?? []).map((t) => t.franchise_id))];
  const { data: franchises, error: franchiseErr } = await supabase
    .from("franchises")
    .select("id, display_name")
    .in("id", franchiseIds.length > 0 ? franchiseIds : [""]);
  if (franchiseErr) throw franchiseErr;
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));

  return (teams ?? [])
    .map((t) => {
      const year = yearBySeasonId.get(t.season_id);
      if (year === undefined) return null;
      return {
        year,
        franchiseId: t.franchise_id,
        managerName: nameByFranchiseId.get(t.franchise_id) ?? "Unknown",
        teamName: t.name,
      };
    })
    .filter((c): c is SeasonChampion => c !== null)
    .sort((a, b) => b.year - a.year);
}

export async function getFormat(year: number): Promise<SeasonFormat | null> {
  const supabase = createClient();
  const { data: season, error } = await supabase
    .from("seasons")
    .select("id, regular_weeks, playoff_teams, divisions, playoff_matchup_period_length, draft_type, keeper_count")
    .eq("year", year)
    .maybeSingle();
  if (error) throw error;
  if (!season) return null;

  const { count, error: countErr } = await supabase
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("season_id", season.id);
  if (countErr) throw countErr;

  return {
    teamCount: count ?? 0,
    matchupPeriodCount: season.regular_weeks,
    playoffTeamCount: season.playoff_teams,
    divisions: (season.divisions as { name: string; size: number }[] | null) ?? [],
    playoffMatchupPeriodLength: season.playoff_matchup_period_length,
    draftType: season.draft_type,
    keeperCount: season.keeper_count,
  };
}

/**
 * Career detail for one manager (franchise), spanning every season they
 * fielded a team. Every number here is aggregated from already-stored
 * columns (teams.final_rank, lineup_entries.points, draft_pick_grades,
 * etc.) — never computed scoring, per AGENTS.md "Scoring is data, never
 * code". `bestDraftPicks` uses `draft_pick_grades`, written by
 * scripts/compute-draft-grades.mjs (see that file and
 * src/lib/grading/draftGrades.ts for how VOE / Draft Night Grade are
 * derived), not computed here.
 */
export async function getManagerDetail(franchiseId: string): Promise<ManagerDetail | null> {
  const supabase = createClient();

  const { data: franchise, error: franchiseErr } = await supabase
    .from("franchises")
    .select("id, display_name, retired_season")
    .eq("id", franchiseId)
    .maybeSingle();
  if (franchiseErr) throw franchiseErr;
  if (!franchise) return null;

  const { data: teams, error: teamsErr } = await supabase
    .from("teams")
    .select("id, season_id, wins, losses, ties, final_rank, playoff_seed, points_for")
    .eq("franchise_id", franchiseId);
  if (teamsErr) throw teamsErr;
  if (!teams || teams.length === 0) {
    return {
      franchiseId: franchise.id,
      name: franchise.display_name,
      seasonsActive: [],
      status: franchise.retired_season ? "retired" : "active",
      retiredAfterSeason: franchise.retired_season,
      careerRecord: { wins: 0, losses: 0, ties: 0 },
      averageFinalRank: null,
      bestFinish: null,
      worstFinish: null,
      championships: 0,
      playoffAppearances: 0,
      playoffWins: 0,
      uniquePlayersRostered: 0,
      strongestPosition: null,
      numberOneOverallPicks: 0,
      topScorers: [],
      bestDraftPicks: [],
      worstDraftPicks: [],
      favoritePlayers: [],
      rivalries: [],
      seasonTrend: [],
    };
  }

  const teamIds = teams.map((t) => t.id);
  const seasonIds = [...new Set(teams.map((t) => t.season_id))];

  // lineup_entries alone passes 1,000 rows for a four-season manager, so
  // every growing table is read through fetchAllRows (see I-02).
  const [{ data: seasons, error: seasonsErr }, lineupEntries, matchups, draftPicks] =
    await Promise.all([
      supabase.from("seasons").select("id, year").in("id", seasonIds),
      fetchAllRows((from, to) =>
        supabase
          .from("lineup_entries")
          .select("player_id, team_id, points, is_starter")
          .in("team_id", teamIds)
          .order("id")
          .range(from, to),
      ),
      fetchAllRows((from, to) =>
        supabase
          .from("matchups")
          .select("home_team_id, away_team_id, home_score, away_score, is_playoff, playoff_bracket")
          .eq("is_playoff", true)
          .in("season_id", seasonIds)
          .order("id")
          .range(from, to),
      ),
      fetchAllRows((from, to) =>
        supabase
          .from("draft_picks")
          .select("id, season_id, round, overall_pick, player_id, team_id")
          .in("team_id", teamIds)
          .order("id")
          .range(from, to),
      ),
    ]);
  if (seasonsErr) throw seasonsErr;

  const yearBySeasonId = new Map((seasons ?? []).map((s) => [s.id, s.year]));

  const playerIds = [
    ...new Set([
      ...lineupEntries.map((e) => e.player_id),
      ...draftPicks.map((p) => p.player_id).filter((id): id is string => id != null),
    ]),
  ];
  // Chunked so hundreds of ids never build an over-long request URL.
  const players = await fetchAllRowsIn(playerIds, (ids, from, to) =>
    supabase
      .from("players")
      .select("id, full_name, position")
      .in("id", ids)
      .order("id")
      .range(from, to),
  );
  const playerById = new Map(players.map((p) => [p.id, p]));

  const draftPickIds = draftPicks.map((p) => p.id);
  const grades = await fetchAllRowsIn(draftPickIds, (ids, from, to) =>
    supabase
      .from("draft_pick_grades")
      .select("draft_pick_id, season_points, voe, regrade_grade, adp_at_pick, reach_value, draft_night_grade")
      .in("draft_pick_id", ids)
      .order("draft_pick_id")
      .range(from, to),
  );
  const gradeByPickId = new Map(grades.map((g) => [g.draft_pick_id, g]));

  const seasonTrend: ManagerSeasonPoint[] = teams
    .map((t) => ({
      year: yearBySeasonId.get(t.season_id) ?? 0,
      pointsFor: t.points_for ?? 0,
      finalRank: t.final_rank,
    }))
    .filter((p) => p.year !== 0)
    .sort((a, b) => a.year - b.year);

  // Career record + finish stats
  const careerRecord = teams.reduce(
    (acc, t) => {
      acc.wins += t.wins ?? 0;
      acc.losses += t.losses ?? 0;
      acc.ties += t.ties ?? 0;
      return acc;
    },
    { wins: 0, losses: 0, ties: 0 },
  );
  const finalRanks = teams.map((t) => t.final_rank).filter((r): r is number => r != null);
  const averageFinalRank =
    finalRanks.length > 0 ? finalRanks.reduce((a, b) => a + b, 0) / finalRanks.length : null;
  const bestFinish = finalRanks.length > 0 ? Math.min(...finalRanks) : null;
  const worstFinish = finalRanks.length > 0 ? Math.max(...finalRanks) : null;
  const championships = finalRanks.filter((r) => r === 1).length;
  const playoffAppearances = teams.filter((t) => t.playoff_seed != null).length;

  // Playoff wins
  const teamIdSet = new Set(teamIds);
  const playoffWins = matchups.filter((m) => isWinnersBracketWin(m, teamIdSet)).length;

  // Roster turnover + strongest position + top scorers
  const uniquePlayersRostered = new Set(lineupEntries.map((e) => e.player_id)).size;

  const pointsByPosition = new Map<string, number>();
  const pointsByPlayer = new Map<string, number>();
  const seasonsByPlayer = new Map<string, Set<number>>();
  for (const entry of lineupEntries) {
    if (entry.points == null) continue;
    const player = playerById.get(entry.player_id);
    if (player) {
      pointsByPosition.set(
        player.position,
        (pointsByPosition.get(player.position) ?? 0) + entry.points,
      );
    }
    pointsByPlayer.set(entry.player_id, (pointsByPlayer.get(entry.player_id) ?? 0) + entry.points);
    const year = yearBySeasonId.get(teams.find((t) => t.id === entry.team_id)?.season_id ?? "");
    if (year != null) {
      const set = seasonsByPlayer.get(entry.player_id) ?? new Set<number>();
      set.add(year);
      seasonsByPlayer.set(entry.player_id, set);
    }
  }

  let strongestPosition: ManagerDetail["strongestPosition"] = null;
  for (const [position, totalPoints] of pointsByPosition) {
    if (!strongestPosition || totalPoints > strongestPosition.totalPoints) {
      strongestPosition = { position, totalPoints };
    }
  }

  const topScorers: ManagerTopScorer[] = [...pointsByPlayer.entries()]
    .map(([playerId, totalPoints]) => {
      const player = playerById.get(playerId);
      return {
        playerId,
        name: player?.full_name ?? "Unknown",
        position: player?.position ?? "Unknown",
        totalPoints,
        seasons: [...(seasonsByPlayer.get(playerId) ?? [])].sort((a, b) => a - b),
      };
    })
    // Explicit tiebreak by name: rows are read in id order, so input order
    // carries no meaning (I-02).
    .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name))
    .slice(0, 5);

  const startsByPlayer = new Map<string, number>();
  const seasonsStartedByPlayer = new Map<string, Set<number>>();
  for (const entry of lineupEntries) {
    if (!entry.is_starter) continue;
    startsByPlayer.set(entry.player_id, (startsByPlayer.get(entry.player_id) ?? 0) + 1);
    const year = yearBySeasonId.get(teams.find((t) => t.id === entry.team_id)?.season_id ?? "");
    if (year != null) {
      const set = seasonsStartedByPlayer.get(entry.player_id) ?? new Set<number>();
      set.add(year);
      seasonsStartedByPlayer.set(entry.player_id, set);
    }
  }
  const favoritePlayers = pickFavorites(
    startsByPlayer,
    (id) => playerById.get(id)?.full_name ?? "",
  ).map((playerId) => {
    const player = playerById.get(playerId);
    return {
      playerId,
      name: player?.full_name ?? "Unknown",
      position: player?.position ?? "Unknown",
      starts: startsByPlayer.get(playerId) ?? 0,
      seasons: [...(seasonsStartedByPlayer.get(playerId) ?? [])].sort((x, y) => x - y),
    };
  });

  // #1 overall picks
  const numberOneOverallPicks = draftPicks.filter((p) => p.overall_pick === 1).length;

  // Best draft picks by VOE (Regrade), falling back to Draft Night Grade
  // context alongside it — see draft_pick_grades comment above.
  const bestDraftPicks: ManagerDraftPick[] = draftPicks
    .map((pick) => {
      const grade = gradeByPickId.get(pick.id);
      const player = pick.player_id ? playerById.get(pick.player_id) : null;
      return {
        playerId: pick.player_id,
        playerName: player?.full_name ?? null,
        year: yearBySeasonId.get(pick.season_id) ?? 0,
        round: pick.round,
        overallPick: pick.overall_pick,
        seasonPoints: grade?.season_points ?? null,
        voe: grade?.voe ?? null,
        regradeGrade: grade?.regrade_grade ?? null,
        adpAtPick: grade?.adp_at_pick ?? null,
        reachValue: grade?.reach_value ?? null,
        draftNightGrade: grade?.draft_night_grade ?? null,
      };
    })
    .filter((p) => p.voe != null)
    .sort((a, b) => (b.voe ?? 0) - (a.voe ?? 0) || a.year - b.year || a.overallPick - b.overallPick)
    .slice(0, 5);

  const draftPicksWithGrades: ManagerDraftPick[] = draftPicks.map((pick) => {
    const grade = gradeByPickId.get(pick.id);
    const player = pick.player_id ? playerById.get(pick.player_id) : null;
    return {
      playerId: pick.player_id,
      playerName: player?.full_name ?? null,
      year: yearBySeasonId.get(pick.season_id) ?? 0,
      round: pick.round,
      overallPick: pick.overall_pick,
      seasonPoints: grade?.season_points ?? null,
      voe: grade?.voe ?? null,
      regradeGrade: grade?.regrade_grade ?? null,
      adpAtPick: grade?.adp_at_pick ?? null,
      reachValue: grade?.reach_value ?? null,
      draftNightGrade: grade?.draft_night_grade ?? null,
    };
  });
  const worstDraftPicks: ManagerDraftPick[] = draftPicksWithGrades
    .filter((p) => p.voe != null)
    .sort((a, b) => (a.voe ?? 0) - (b.voe ?? 0) || a.year - b.year || a.overallPick - b.overallPick)
    .slice(0, 5);

  // Rivalries: reuses the same regular-season, non-excluded matchup data
  // as /h2h (getHeadToHead, which honors seasons.exclude_from_alltime),
  // scoped down to this one franchise's opponents, sorted by games
  // played (most-played rivalry first).
  const h2h = await getHeadToHead();
  const myRow = h2h.find((r) => r.franchiseId === franchiseId);
  const rivalries: ManagerRivalry[] = myRow
    ? [...myRow.cells.entries()]
        .map(([opponentFranchiseId, cell]) => ({
          opponentFranchiseId,
          opponentName: h2h.find((r) => r.franchiseId === opponentFranchiseId)?.managerName ?? "Unknown",
          wins: cell.wins,
          losses: cell.losses,
          ties: cell.ties,
          pointsFor: cell.pointsFor,
          pointsAgainst: cell.pointsAgainst,
          games: cell.wins + cell.losses + cell.ties,
        }))
        .sort((a, b) => b.games - a.games || b.wins - a.wins || a.opponentName.localeCompare(b.opponentName))
    : [];

  return {
    franchiseId: franchise.id,
    name: franchise.display_name,
    seasonsActive: [...yearBySeasonId.values()]
      .filter((y): y is number => y != null)
      .sort((a, b) => a - b),
    status: franchise.retired_season ? "retired" : "active",
    retiredAfterSeason: franchise.retired_season,
    careerRecord,
    averageFinalRank,
    bestFinish,
    worstFinish,
    championships,
    playoffAppearances,
    playoffWins,
    uniquePlayersRostered,
    strongestPosition,
    numberOneOverallPicks,
    topScorers,
    bestDraftPicks,
    worstDraftPicks,
    favoritePlayers,
    rivalries,
    seasonTrend,
  };
}

export interface HeadToHeadCell {
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface HeadToHeadRow {
  franchiseId: string;
  managerName: string;
  isRetired: boolean;
  matchups: number;
  totalWins: number;
  totalLosses: number;
  totalTies: number;
  pointsFor: number;
  pointsAgainst: number;
  cells: Map<string, HeadToHeadCell>;
}

/** Cross-season regular-season matchup matrix. Computes only from stored
 * `matchups` rows, treating each game where a franchise was the home or away
 * team as one row of data. A tie is any *final* game where both scores are
 * equal; wins/losses are determined by the higher score. Games that
 * haven't finished yet are ignored entirely, not just games missing a
 * score -- ESPN reports an in-progress week as `0-0` (not null) until it
 * locks, and without the `is_final` check that reads as a played tie for
 * every matchup in the current week, every week, until the season ends.
 * Seasons flagged `exclude_from_alltime` (2023) don't count toward the
 * matrix at all -- see migration 20261210000001_season_lock.sql. */
export async function getHeadToHead(): Promise<HeadToHeadRow[]> {
  const supabase = createClient();
  // All-time regular-season matchups grow ~70 a season, so page them.
  const [
    matchups,
    { data: teams, error: teamsErr },
    { data: seasons, error: seasonsErr },
    { data: franchises, error: franchisesErr },
  ] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select("home_team_id, away_team_id, home_score, away_score, is_playoff, is_final, season_id")
        .eq("is_playoff", false)
        .order("id")
        .range(from, to),
    ),
    supabase.from("teams").select("id, franchise_id, season_id"),
    supabase.from("seasons").select("id, year, exclude_from_alltime"),
    supabase.from("franchises").select("id, display_name, retired_season"),
  ]);
  if (teamsErr) throw teamsErr;
  if (seasonsErr) throw seasonsErr;
  if (franchisesErr) throw franchisesErr;

  const excludedSeasonIds = new Set(
    (seasons ?? []).filter((s) => s.exclude_from_alltime).map((s) => s.id),
  );
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const retiredByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.retired_season != null]));
  const franchiseByTeamId = new Map((teams ?? []).map((t) => [t.id, t.franchise_id]));

  const rows = new Map<string, HeadToHeadRow>();
  function ensureRow(franchiseId: string): HeadToHeadRow {
    const existing = rows.get(franchiseId);
    if (existing) return existing;
    const created: HeadToHeadRow = {
      franchiseId,
      managerName: nameByFranchiseId.get(franchiseId) ?? "Unknown",
      isRetired: retiredByFranchiseId.get(franchiseId) ?? false,
      matchups: 0,
      totalWins: 0,
      totalLosses: 0,
      totalTies: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      cells: new Map<string, HeadToHeadCell>(),
    };
    rows.set(franchiseId, created);
    return created;
  }
  function ensureCell(row: HeadToHeadRow, opponentId: string): HeadToHeadCell {
    const existing = row.cells.get(opponentId);
    if (existing) return existing;
    const created: HeadToHeadCell = { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 };
    row.cells.set(opponentId, created);
    return created;
  }

  for (const m of matchups) {
    if (excludedSeasonIds.has(m.season_id)) continue;
    const homeId = franchiseByTeamId.get(m.home_team_id);
    const awayId = franchiseByTeamId.get(m.away_team_id);
    if (!homeId || !awayId || homeId === awayId) continue;
    if (!m.is_final || m.home_score == null || m.away_score == null) continue;

    const homeRow = ensureRow(homeId);
    const awayRow = ensureRow(awayId);
    const homeCell = ensureCell(homeRow, awayId);
    const awayCell = ensureCell(awayRow, homeId);

    homeRow.matchups += 1;
    awayRow.matchups += 1;
    homeRow.pointsFor += m.home_score;
    homeRow.pointsAgainst += m.away_score;
    awayRow.pointsFor += m.away_score;
    awayRow.pointsAgainst += m.home_score;
    homeCell.pointsFor += m.home_score;
    homeCell.pointsAgainst += m.away_score;
    awayCell.pointsFor += m.away_score;
    awayCell.pointsAgainst += m.home_score;

    if (m.home_score > m.away_score) {
      homeRow.totalWins += 1;
      awayRow.totalLosses += 1;
      homeCell.wins += 1;
      awayCell.losses += 1;
    } else if (m.away_score > m.home_score) {
      awayRow.totalWins += 1;
      homeRow.totalLosses += 1;
      awayCell.wins += 1;
      homeCell.losses += 1;
    } else {
      homeRow.totalTies += 1;
      awayRow.totalTies += 1;
      homeCell.ties += 1;
      awayCell.ties += 1;
    }
  }

  return [...rows.values()].sort((a, b) => a.managerName.localeCompare(b.managerName));
}

export interface DraftBoardPick {
  year: number;
  round: number;
  pickInRound: number;
  overallPick: number;
  franchiseId: string;
  managerName: string;
  playerName: string | null;
  playerId: string | null;
  position: string | null;
  nflTeam: string | null;
  seasonPoints: number | null;
  voe: number | null;
  regradeGrade: string | null;
  adpAtPick: number | null;
  draftNightGrade: string | null;
  keeper: boolean;
}

/** Full league draft history with VOE regrade and Draft Night Grade for
 * every pick where grades have been computed. Empty (or partially empty)
 * boards are returned for seasons that don't have draft data yet rather
 * than filtering them out. */
export async function getDraftBoard(): Promise<DraftBoardPick[]> {
  const supabase = createClient();
  // draft_picks, players and draft_pick_grades all grow every season, so they
  // are paged past the 1,000-row cap (see I-02).
  const [
    { data: seasons, error: seasonsErr },
    picks,
    players,
    { data: franchises, error: franchisesErr },
    { data: teams, error: teamsErr },
  ] = await Promise.all([
    supabase.from("seasons").select("id, year"),
    fetchAllRows((from, to) =>
      supabase
        .from("draft_picks")
        .select("id, season_id, round, pick_in_round, overall_pick, team_id, player_id, keeper")
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("players")
        .select("id, full_name, position, nfl_team")
        .order("id")
        .range(from, to),
    ),
    supabase.from("franchises").select("id, display_name"),
    supabase.from("teams").select("id, franchise_id, season_id"),
  ]);
  if (seasonsErr) throw seasonsErr;
  if (franchisesErr) throw franchisesErr;
  if (teamsErr) throw teamsErr;

  const yearBySeasonId = new Map((seasons ?? []).map((s) => [s.id, s.year]));
  const playerById = new Map(players.map((p) => [p.id, p]));
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const franchiseByTeamId = new Map((teams ?? []).map((t) => [t.id, t.franchise_id]));

  const grades = await fetchAllRows((from, to) =>
    supabase
      .from("draft_pick_grades")
      .select("draft_pick_id, season_points, voe, regrade_grade, adp_at_pick, draft_night_grade")
      .order("draft_pick_id")
      .range(from, to),
  );
  const gradeByPickId = new Map(grades.map((g) => [g.draft_pick_id, g]));

  return picks
    .map((p) => {
      const player = p.player_id ? playerById.get(p.player_id) : null;
      const franchiseId = franchiseByTeamId.get(p.team_id) ?? "";
      const grade = gradeByPickId.get(p.id);
      return {
        year: yearBySeasonId.get(p.season_id) ?? 0,
        round: p.round,
        pickInRound: p.pick_in_round,
        overallPick: p.overall_pick,
        franchiseId,
        managerName: nameByFranchiseId.get(franchiseId) ?? "Unknown",
        playerName: player?.full_name ?? null,
        playerId: p.player_id,
        position: player?.position ?? null,
        nflTeam: player?.nfl_team ?? null,
        seasonPoints: grade?.season_points ?? null,
        voe: grade?.voe ?? null,
        regradeGrade: grade?.regrade_grade ?? null,
        adpAtPick: grade?.adp_at_pick ?? null,
        draftNightGrade: grade?.draft_night_grade ?? null,
        keeper: p.keeper,
      };
    })
    .sort((a, b) => a.year - b.year || a.overallPick - b.overallPick);
}

/** Undrafted-gem lists per season for the /draft page: the top
 * never-drafted QBs and flex players by points scored while on a league
 * roster (see `undraftedGems` in lib/draft/summary for the rules). A
 * season only appears if it has lineup_entries to measure. */
export async function getUndraftedGemsByYear(): Promise<Map<number, UndraftedGems>> {
  const supabase = createClient();
  // lineup_entries and draft_picks grow every season, so they (and
  // players) are paged past the 1,000-row cap (see I-02).
  const [
    { data: seasons, error: seasonsErr },
    { data: teams, error: teamsErr },
    { data: franchises, error: franchisesErr },
    players,
    picks,
    entries,
  ] = await Promise.all([
    supabase.from("seasons").select("id, year"),
    supabase.from("teams").select("id, season_id, franchise_id"),
    supabase.from("franchises").select("id, display_name"),
    fetchAllRows((from, to) =>
      supabase
        .from("players")
        .select("id, full_name, position")
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("draft_picks")
        .select("season_id, player_id")
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("lineup_entries")
        .select("team_id, player_id, week, points")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (seasonsErr) throw seasonsErr;
  if (teamsErr) throw teamsErr;
  if (franchisesErr) throw franchisesErr;

  const yearBySeasonId = new Map((seasons ?? []).map((s) => [s.id, s.year]));
  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const seasonByTeamId = new Map((teams ?? []).map((t) => [t.id, t.season_id]));
  const teamInfo = new Map(
    (teams ?? []).map((t) => [
      t.id,
      {
        franchiseId: t.franchise_id,
        managerName: nameByFranchiseId.get(t.franchise_id) ?? "Unknown",
      },
    ]),
  );
  const playersById = new Map(
    players.map((p) => [p.id, { name: p.full_name, position: p.position }]),
  );

  const draftedBySeason = new Map<string, Set<string>>();
  for (const p of picks) {
    if (p.player_id == null) continue;
    const set = draftedBySeason.get(p.season_id) ?? new Set<string>();
    set.add(p.player_id);
    draftedBySeason.set(p.season_id, set);
  }

  const entriesBySeason = new Map<string, GemEntry[]>();
  for (const e of entries) {
    const seasonId = seasonByTeamId.get(e.team_id);
    if (seasonId == null) continue;
    const list = entriesBySeason.get(seasonId) ?? [];
    list.push({ playerId: e.player_id, teamId: e.team_id, week: e.week, points: e.points });
    entriesBySeason.set(seasonId, list);
  }

  const result = new Map<number, UndraftedGems>();
  for (const [seasonId, seasonEntries] of entriesBySeason) {
    const year = yearBySeasonId.get(seasonId);
    if (year == null) continue;
    result.set(
      year,
      undraftedGems(
        seasonEntries,
        draftedBySeason.get(seasonId) ?? new Set<string>(),
        playersById,
        teamInfo,
      ),
    );
  }
  return result;
}

export interface LeagueAward {
  id: string;
  year: number | null;
  title: string;
  note: string | null;
  franchiseId: string | null;
  managerName: string | null;
}

/** League awards and recognitions, newest first. The `awards` table is
 * intended for commissioner-entered honors that don't fit a record query
 * (e.g. "Sacko for worst draft", "Most Improved"). */
export async function getAwards(): Promise<LeagueAward[]> {
  const supabase = createClient();
  const { data: awards, error } = await supabase
    .from("awards")
    .select("id, season_id, title, note, franchise_id");
  if (error) throw error;

  const seasonIds = [...new Set((awards ?? []).map((a) => a.season_id).filter((id): id is string => id != null))];
  const franchiseIds = [...new Set((awards ?? []).map((a) => a.franchise_id).filter((id): id is string => id != null))];

  const [seasonsRes, franchisesRes] = await Promise.all([
    supabase.from("seasons").select("id, year").in("id", seasonIds.length > 0 ? seasonIds : [""]),
    supabase.from("franchises").select("id, display_name").in("id", franchiseIds.length > 0 ? franchiseIds : [""]),
  ]);
  if (seasonsRes.error) throw seasonsRes.error;
  if (franchisesRes.error) throw franchisesRes.error;

  const yearBySeasonId = new Map((seasonsRes.data ?? []).map((s) => [s.id, s.year]));
  const nameByFranchiseId = new Map((franchisesRes.data ?? []).map((f) => [f.id, f.display_name]));

  return (awards ?? [])
    .map((a) => ({
      id: a.id,
      year: a.season_id ? (yearBySeasonId.get(a.season_id) ?? null) : null,
      title: a.title,
      note: a.note,
      franchiseId: a.franchise_id,
      managerName: a.franchise_id ? (nameByFranchiseId.get(a.franchise_id) ?? null) : null,
    }))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
}

export interface FoundingSeason {
  year: number;
  format: SeasonFormat;
  standings: TeamSeasonRecord[];
  champion: TeamSeasonRecord | null;
  note: string;
}

/** One side of a recap matchup: identity, the score, the record this
 * result leaves the franchise with, and the week's starter/bench split. */
export interface RecapSide {
  teamId: string;
  franchiseId: string;
  /** Franchise display name (the manager), as on every other page. */
  managerName: string;
  /** That season's team name. */
  teamName: string;
  score: number;
  /** Regular-season record after this week's games. */
  record: RecapRecord;
  starterPoints: number;
  /** Points left on the bench (non-starter, non-IR slots). */
  benchPoints: number;
  /** The bench's highest-scoring player, when the bench scored at all. */
  benchBest: { playerName: string; position: string; points: number } | null;
}

export interface WeekRecapMatchup {
  home: RecapSide;
  away: RecapSide;
  /** null when the game ended tied. */
  winnerFranchiseId: string | null;
  margin: number;
  isPlayoff: boolean;
  playoffBracket: string | null;
  isChampionship: boolean;
}

export interface WeekRecap {
  year: number;
  week: number;
  /** Season settings, for the header's round label. */
  regularWeeks: number;
  playoffTeams: number;
  /** Winners-bracket games first in playoff weeks (orderMatchups). */
  matchups: WeekRecapMatchup[];
  topScore: RecapSide | null;
  biggestBlowout: WeekRecapMatchup | null;
  /** Highest-scoring starter across the whole week's lineups. */
  topPlayer: {
    playerName: string;
    position: string;
    points: number;
    managerName: string;
    franchiseId: string;
  } | null;
  unluckiestLoss: { side: RecapSide; opponent: RecapSide } | null;
  lowestScore: RecapSide | null;
  /** The team that left the most points on its bench. */
  benchBlunder: RecapSide | null;
  /** Set when the week contains exactly one championship decider. */
  champion: { winner: RecapSide; loser: RecapSide } | null;
}

/** Get a weekly recap from stored matchups and lineup entries. Highlights
 * are computed from the scores already in the database (see AGENTS.md:
 * scoring is data, never code). If no final matchups are found for the
 * week, returns an empty recap. */
export async function getWeekRecap(year: number, week: number): Promise<WeekRecap> {
  const supabase = createClient();
  const { data: season, error: seasonErr } = await supabase
    .from("seasons")
    .select("id, regular_weeks, playoff_teams")
    .eq("year", year)
    .maybeSingle();
  if (seasonErr) throw seasonErr;

  const empty: WeekRecap = {
    year,
    week,
    regularWeeks: season?.regular_weeks ?? 0,
    playoffTeams: season?.playoff_teams ?? 0,
    matchups: [],
    topScore: null,
    biggestBlowout: null,
    topPlayer: null,
    unluckiestLoss: null,
    lowestScore: null,
    benchBlunder: null,
    champion: null,
  };
  if (!season) return empty;

  // A season holds ~5 matchups x 17 weeks per 10 teams -- far under the
  // 1,000-row cap, so no fetchAllRows needed here (I-02). The whole
  // season is read at once because each side's "record after this week"
  // counts earlier games too.
  const [
    { data: matchups, error: matchupsErr },
    { data: teams, error: teamsErr },
    { data: franchises, error: franchisesErr },
  ] = await Promise.all([
    supabase
      .from("matchups")
      .select(
        "week, home_team_id, away_team_id, home_score, away_score, is_playoff, playoff_bracket, is_championship, is_final",
      )
      .eq("season_id", season.id)
      .order("id"),
    supabase.from("teams").select("id, franchise_id, name").eq("season_id", season.id),
    supabase.from("franchises").select("id, display_name"),
  ]);
  if (matchupsErr) throw matchupsErr;
  if (teamsErr) throw teamsErr;
  if (franchisesErr) throw franchisesErr;

  const nameByFranchiseId = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const franchiseByTeamId = new Map((teams ?? []).map((t) => [t.id, t.franchise_id]));
  const teamNameById = new Map((teams ?? []).map((t) => [t.id, t.name]));

  const seasonGames: RecapSeasonGame[] = (matchups ?? []).map((m) => ({
    week: m.week,
    isFinal: m.is_final,
    isPlayoff: m.is_playoff,
    homeFranchiseId: franchiseByTeamId.get(m.home_team_id) ?? null,
    awayFranchiseId: franchiseByTeamId.get(m.away_team_id) ?? null,
    homeScore: Number(m.home_score ?? 0),
    awayScore: Number(m.away_score ?? 0),
  }));

  // ESPN reports an in-progress week as `0-0`, not null, until it locks
  // -- without the is_final check, a still-live week reads as every
  // game being a played, tied 0-0 blowout/nailbiter.
  const weekRows = (matchups ?? []).filter((m) => m.week === week && m.is_final);
  if (weekRows.length === 0) return empty;

  // lineup_entries grows every week, so it is paged past the 1,000-row
  // cap (see I-02). One query filtered by the week's team_ids and week.
  const weekTeamIds = [...new Set(weekRows.flatMap((m) => [m.home_team_id, m.away_team_id]))];
  const entries = await fetchAllRows((from, to) =>
    supabase
      .from("lineup_entries")
      .select("team_id, player_id, slot_code, is_starter, points")
      .eq("week", week)
      .in("team_id", weekTeamIds)
      .order("id")
      .range(from, to),
  );

  const playerIds = [...new Set(entries.map((e) => e.player_id))];
  const players = await fetchAllRowsIn(playerIds, (idChunk, from, to) =>
    supabase
      .from("players")
      .select("id, full_name, position")
      .in("id", idChunk)
      .order("id")
      .range(from, to),
  );
  const playerById = new Map(players.map((p) => [p.id, p]));

  const weekEntries: RecapLineupEntry[] = [];
  const entriesByTeam = new Map<string, RecapLineupEntry[]>();
  for (const e of entries) {
    const player = playerById.get(e.player_id);
    const lineupEntry: RecapLineupEntry = {
      teamId: e.team_id,
      playerId: e.player_id,
      playerName: player?.full_name ?? "Unknown",
      position: player?.position ?? "",
      isStarter: e.is_starter,
      slotCode: e.slot_code,
      points: e.points,
    };
    weekEntries.push(lineupEntry);
    const list = entriesByTeam.get(e.team_id) ?? [];
    list.push(lineupEntry);
    entriesByTeam.set(e.team_id, list);
  }

  function buildSide(teamId: string, score: number): RecapSide {
    const franchiseId = franchiseByTeamId.get(teamId) ?? "";
    const teamEntries = entriesByTeam.get(teamId) ?? [];
    const bench = benchPoints(teamEntries);
    const starterPoints = teamEntries.reduce(
      (sum, e) => sum + (e.isStarter ? (e.points ?? 0) : 0),
      0,
    );
    return {
      teamId,
      franchiseId,
      managerName:
        nameByFranchiseId.get(franchiseId) ?? teamNameById.get(teamId) ?? "Unknown",
      teamName: (teamNameById.get(teamId) ?? "Unknown").trim(),
      score,
      record: recordAfterWeek(seasonGames, franchiseId, week),
      starterPoints,
      benchPoints: bench.points,
      benchBest: bench.best
        ? {
            playerName: bench.best.playerName,
            position: bench.best.position,
            points: bench.best.points ?? 0,
          }
        : null,
    };
  }

  const normalized: WeekRecapMatchup[] = weekRows.map((m) => {
    const home = buildSide(m.home_team_id, Number(m.home_score ?? 0));
    const away = buildSide(m.away_team_id, Number(m.away_score ?? 0));
    return {
      home,
      away,
      winnerFranchiseId:
        home.score > away.score
          ? home.franchiseId
          : away.score > home.score
            ? away.franchiseId
            : null,
      margin: Math.abs(home.score - away.score),
      isPlayoff: m.is_playoff,
      playoffBracket: m.playoff_bracket,
      isChampionship: m.is_championship,
    };
  });

  const sideByFranchiseId = new Map<string, RecapSide>();
  let topScore: RecapSide | null = null;
  let unluckiestLoss: WeekRecap["unluckiestLoss"] = null;
  for (const m of normalized) {
    for (const [side, opponent] of [
      [m.home, m.away],
      [m.away, m.home],
    ] as const) {
      sideByFranchiseId.set(side.franchiseId, side);
      if (side.score > (topScore?.score ?? -Infinity)) topScore = side;
      if (
        side.score < opponent.score &&
        side.score > (unluckiestLoss?.side.score ?? -Infinity)
      ) {
        unluckiestLoss = { side, opponent };
      }
    }
  }

  // A tied game is not a blowout.
  const biggestBlowout =
    normalized.filter((m) => m.margin > 0).sort((a, b) => b.margin - a.margin)[0] ?? null;

  const low = lowestScore(seasonGames.filter((g) => g.week === week));
  const lowestSide = low == null ? null : (sideByFranchiseId.get(low.franchiseId) ?? null);

  const best = topStarter(weekEntries);
  const topPlayer =
    best == null
      ? null
      : {
          playerName: best.playerName,
          position: best.position,
          points: best.points ?? 0,
          managerName:
            nameByFranchiseId.get(franchiseByTeamId.get(best.teamId) ?? "") ?? "Unknown",
          franchiseId: franchiseByTeamId.get(best.teamId) ?? "",
        };

  // Without lineup data, or when every bench scored 0, there is no bench to shame.
  let benchBlunder: RecapSide | null = null;
  if (entries.length > 0) {
    for (const side of sideByFranchiseId.values()) {
      if (side.benchPoints > (benchBlunder?.benchPoints ?? 0)) benchBlunder = side;
    }
  }

  // The champion banner needs exactly one winners-bracket championship
  // decider in this week; anything else falls back to the top-score strip.
  const champGames = normalized.filter(
    (m) => m.isChampionship && m.playoffBracket === "winners",
  );
  let champion: WeekRecap["champion"] = null;
  if (champGames.length === 1) {
    const [champGame] = champGames;
    if (champGame.winnerFranchiseId !== null) {
      const winner =
        champGame.winnerFranchiseId === champGame.home.franchiseId
          ? champGame.home
          : champGame.away;
      champion = { winner, loser: winner === champGame.home ? champGame.away : champGame.home };
    }
  }

  return {
    year,
    week,
    regularWeeks: season.regular_weeks,
    playoffTeams: season.playoff_teams,
    matchups: orderMatchups(normalized),
    topScore,
    biggestBlowout,
    topPlayer,
    unluckiestLoss,
    lowestScore: lowestSide,
    benchBlunder,
    champion,
  };
}

/** Weeks with a recap worth generating -- i.e. every matchup in that
 * week is final. A week with any still-live (`is_final = false`)
 * matchup is excluded entirely rather than partially recapped, since
 * ESPN reports an in-progress game as `0-0`, not null. */
export async function getSeasonWeeks(year: number): Promise<number[]> {
  const seasonId = await getSeasonId(year);
  if (!seasonId) return [];
  const supabase = createClient();
  const { data, error } = await supabase
    .from("matchups")
    .select("week, is_final")
    .eq("season_id", seasonId)
    .order("week");
  if (error) throw error;

  const finalByWeek = new Map<number, boolean>();
  for (const m of data ?? []) {
    finalByWeek.set(m.week, (finalByWeek.get(m.week) ?? true) && m.is_final);
  }
  return [...finalByWeek.entries()]
    .filter(([, allFinal]) => allFinal)
    .map(([week]) => week)
    .sort((a, b) => a - b);
}

/** 2023 founding season, deliberately isolated from all-time records.
 * The same stored data as any other season, but returned with the explicit
 * caveat that the format and scoring rules were materially different (8
 * teams, 6 playoff spots, no keepers). */
export async function getFoundingSeason(): Promise<FoundingSeason | null> {
  const year = 2023;
  const [format, standings] = await Promise.all([getFormat(year), getStandings(year)]);
  if (standings.length === 0) return null;
  return {
    year,
    format: format ?? { teamCount: 8, matchupPeriodCount: 14, playoffTeamCount: 6, divisions: [], playoffMatchupPeriodLength: null, draftType: null, keeperCount: 0 },
    standings,
    champion: standings.find((t) => t.finalRank === 1) ?? null,
    note:
      "The league's first season. Eight teams, six playoff spots, and scoring settings that differed from every season after it. It is preserved as founding history but is intentionally excluded from all-time record comparisons.",
  };
}
