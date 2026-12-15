/**
 * Top-N leaderboards behind each all-time record in the Hall of Fame. Every
 * number comes from the record engine (engine.ts) -- this file only
 * ranks what the engine returns, so a leaderboard's #1 is computed the
 * same way as the stored record it sits under.
 *
 * Inputs follow the same split as scripts/compute-records.mjs:
 * `completedGames` is the season-total pool from seasonPools.ts (regular games once a
 * season's regular season is final, playoff games once it is locked; season totals, margins,
 * streaks, luck, schedule, career), `weeklyGames` add the already-final
 * weeks of a season in progress (single-week high/low only).
 */
import {
  careerRecords,
  longestStreaksPerFranchise,
  seasonAllPlayLuck,
  seasonMargins,
  seasonTotals,
  toughestSchedule,
} from "./engine";
import type { DrafterCareer } from "@/lib/draft/summary";
import type { TeamWeekResult } from "./types";

export interface LeaderboardEntry {
  /** Competition rank: ties share a rank and the next rank skips
   * (1, 2, 2, 4). */
  rank: number;
  franchiseId: string;
  value: number;
  context: Record<string, unknown>;
}

interface Candidate {
  franchiseId: string;
  value: number;
  context: Record<string, unknown>;
}

/**
 * Sorts best-first and keeps every entry ranked `n` or better. Ties are
 * never broken, so a tie at the cutoff can return more than `n` rows.
 * Order within a tie is by season, then week, then franchise id, purely
 * so the output is stable.
 */
export function rankTop(items: Candidate[], direction: "asc" | "desc", n = 5): LeaderboardEntry[] {
  const sorted = [...items].sort((a, b) => {
    const byValue = direction === "asc" ? a.value - b.value : b.value - a.value;
    if (byValue !== 0) return byValue;
    const sa = Number(a.context.seasonYear ?? 0);
    const sb = Number(b.context.seasonYear ?? 0);
    if (sa !== sb) return sa - sb;
    const wa = Number(a.context.week ?? 0);
    const wb = Number(b.context.week ?? 0);
    if (wa !== wb) return wa - wb;
    return a.franchiseId.localeCompare(b.franchiseId);
  });
  const out: LeaderboardEntry[] = [];
  sorted.forEach((item, i) => {
    const prev = out[out.length - 1];
    const rank = prev && prev.value === item.value ? prev.rank : i + 1;
    if (rank <= n) out.push({ rank, ...item });
  });
  return out;
}

const MIN_GAMES_FOR_WIN_PCT = 14;

/** Top-N leaderboard for every all-time record key the engine can rank. */
export function allTimeLeaderboards(
  completedGames: TeamWeekResult[],
  weeklyGames: TeamWeekResult[],
  n = 5,
): Map<string, LeaderboardEntry[]> {
  const regular = completedGames.filter((g) => !g.isPlayoff);
  const playoff = completedGames.filter((g) => g.isPlayoff);
  const weeklyRegular = weeklyGames.filter((g) => !g.isPlayoff);
  const weeklyPlayoff = weeklyGames.filter((g) => g.isPlayoff);

  const regularTotals = seasonTotals(regular);
  const playoffTotals = seasonTotals(playoff);
  const margins = seasonMargins(regular);
  const luck = seasonAllPlayLuck(regular);
  const schedules = toughestSchedule(regular, regularTotals);
  const careers = careerRecords(completedGames);

  const week = (g: TeamWeekResult): Candidate => ({
    franchiseId: g.franchiseId,
    value: g.points,
    context: { seasonYear: g.seasonYear, week: g.week, opponentFranchiseId: g.opponentFranchiseId },
  });
  const seasonTotal = (t: (typeof regularTotals)[number]): Candidate => ({
    franchiseId: t.franchiseId,
    value: t.totalPoints,
    context: { seasonYear: t.seasonYear },
  });
  const streak = (s: ReturnType<typeof longestStreaksPerFranchise>[number]): Candidate => ({
    franchiseId: s.franchiseId,
    value: s.length,
    context: {
      startSeasonYear: s.startSeasonYear,
      startWeek: s.startWeek,
      endSeasonYear: s.endSeasonYear,
      endWeek: s.endWeek,
      crossSeason: s.crossSeason,
    },
  });
  const luckRow = (l: (typeof luck)[number]): Candidate => ({
    franchiseId: l.franchiseId,
    value: l.luckGap,
    context: { seasonYear: l.seasonYear, actualWins: l.actualWins, wouldBeWins: l.wouldBeWins },
  });
  const schedule = (s: (typeof schedules)[number]): Candidate => ({
    franchiseId: s.franchiseId,
    value: s.opponentPointsSum,
    context: { seasonYear: s.seasonYear },
  });

  const boards = new Map<string, LeaderboardEntry[]>();
  boards.set("alltime_highest_scoring_season", rankTop(regularTotals.map(seasonTotal), "desc", n));
  boards.set("alltime_lowest_scoring_season", rankTop(regularTotals.map(seasonTotal), "asc", n));
  boards.set("alltime_highest_scoring_playoff_run", rankTop(playoffTotals.map(seasonTotal), "desc", n));
  boards.set("alltime_highest_single_week_regular", rankTop(weeklyRegular.map(week), "desc", n));
  boards.set("alltime_lowest_single_week_regular", rankTop(weeklyRegular.map(week), "asc", n));
  boards.set("alltime_highest_single_week_playoff", rankTop(weeklyPlayoff.map(week), "desc", n));
  boards.set("alltime_lowest_single_week_playoff", rankTop(weeklyPlayoff.map(week), "asc", n));
  boards.set(
    "alltime_best_avg_margin_of_victory",
    rankTop(
      margins
        .filter((m) => m.avgMarginOfVictory != null)
        .map((m) => ({ franchiseId: m.franchiseId, value: m.avgMarginOfVictory ?? 0, context: { seasonYear: m.seasonYear } })),
      "desc",
      n,
    ),
  );
  boards.set(
    "alltime_worst_avg_margin_of_defeat",
    rankTop(
      margins
        .filter((m) => m.avgMarginOfDefeat != null)
        .map((m) => ({ franchiseId: m.franchiseId, value: m.avgMarginOfDefeat ?? 0, context: { seasonYear: m.seasonYear } })),
      "desc",
      n,
    ),
  );
  boards.set("alltime_longest_win_streak", rankTop(longestStreaksPerFranchise(regular, "win").map(streak), "desc", n));
  boards.set("alltime_longest_losing_streak", rankTop(longestStreaksPerFranchise(regular, "loss").map(streak), "desc", n));
  boards.set("alltime_luckiest_season", rankTop(luck.map(luckRow), "desc", n));
  boards.set("alltime_unluckiest_season", rankTop(luck.map(luckRow), "asc", n));
  boards.set("alltime_toughest_schedule", rankTop(schedules.map(schedule), "desc", n));
  boards.set("alltime_easiest_schedule", rankTop(schedules.map(schedule), "asc", n));
  boards.set(
    "alltime_most_regular_season_wins",
    rankTop(careers.map((c) => ({ franchiseId: c.franchiseId, value: c.wins, context: { games: c.games } })), "desc", n),
  );
  boards.set(
    "alltime_most_regular_season_losses",
    rankTop(careers.map((c) => ({ franchiseId: c.franchiseId, value: c.losses, context: { games: c.games } })), "desc", n),
  );
  boards.set(
    "alltime_best_win_percentage",
    rankTop(
      careers
        .filter((c) => c.games >= MIN_GAMES_FOR_WIN_PCT)
        .map((c) => ({
          franchiseId: c.franchiseId,
          value: c.winPct,
          context: { wins: c.wins, losses: c.losses, ties: c.ties, games: c.games },
        })),
      "desc",
      n,
    ),
  );
  return boards;
}

/**
 * True when a leaderboard's rank-1 rows agree with the stored record:
 * same value at the stored precision (record_results keeps two
 * decimals, so a 0.786 win percentage is stored as 0.79) and the same
 * set of holders. The page only shows a leaderboard that passes, so the
 * top 5 can never contradict the record printed above it.
 */
export function agreesWithRecord(
  board: LeaderboardEntry[],
  recordValue: number,
  holderIds: string[],
): boolean {
  const top = board.filter((e) => e.rank === 1);
  if (top.length === 0 || holderIds.length === 0) return false;
  const cents = (v: number) => Math.round(v * 100);
  if (cents(top[0].value) !== cents(recordValue)) return false;
  const a = [...new Set(top.map((e) => e.franchiseId))].sort();
  const b = [...new Set(holderIds)].sort();
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export interface SingleGameRecordDefinition {
  key: string;
  title: string;
  description: string;
  direction: "asc" | "desc";
  shame: boolean;
  /** A record about the game itself, not one side: shown as "A vs B"
   * with no winner credited. */
  matchup: boolean;
}

/** Records about one game, ranked straight from the scores. */
export const SINGLE_GAME_RECORDS: SingleGameRecordDefinition[] = [
  { key: "game_biggest_blowout", title: "Biggest Blowout", description: "Largest winning margin in one game.", direction: "desc", shame: false, matchup: false },
  { key: "game_narrowest_win", title: "Narrowest Win", description: "Smallest winning margin in one game. Ties don't count.", direction: "asc", shame: false, matchup: false },
  { key: "game_heartbreak_loss", title: "Heartbreak Loss", description: "Most points scored in a loss.", direction: "desc", shame: true, matchup: false },
  { key: "game_stolen_win", title: "Stolen Win", description: "Fewest points scored in a win.", direction: "asc", shame: false, matchup: false },
  { key: "game_shootout", title: "Shootout", description: "Highest combined score in one game.", direction: "desc", shame: false, matchup: true },
  { key: "game_snoozer", title: "Snoozer", description: "Lowest combined score in one game.", direction: "asc", shame: true, matchup: true },
];

/**
 * Top-N for each single-game record. `games` are regular-season rows
 * (both sides of each game). Win/loss records rank the winning (or
 * losing) side; combined-score records count each game once and are
 * shown as a matchup.
 */
export function singleGameLeaderboards(games: TeamWeekResult[], n = 5): Map<string, LeaderboardEntry[]> {
  const regular = games.filter((g) => !g.isPlayoff);
  const ctx = (g: TeamWeekResult, extra: Record<string, unknown> = {}) => ({
    seasonYear: g.seasonYear,
    week: g.week,
    opponentFranchiseId: g.opponentFranchiseId,
    score: g.points,
    opponentScore: g.opponentPoints,
    ...extra,
  });
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const wins = regular.filter((g) => g.points > g.opponentPoints);
  const losses = regular.filter((g) => g.points < g.opponentPoints);
  // One row per game (taken from the winning side, or for a tie the side
  // whose id sorts first). Shown as a matchup, so no winner is credited.
  const perGame = regular.filter(
    (g) => g.points > g.opponentPoints || (g.points === g.opponentPoints && g.franchiseId < g.opponentFranchiseId),
  );

  const pick: Record<string, Candidate[]> = {
    game_biggest_blowout: wins.map((g) => ({ franchiseId: g.franchiseId, value: round2(g.points - g.opponentPoints), context: ctx(g) })),
    game_narrowest_win: wins.map((g) => ({ franchiseId: g.franchiseId, value: round2(g.points - g.opponentPoints), context: ctx(g) })),
    game_heartbreak_loss: losses.map((g) => ({ franchiseId: g.franchiseId, value: g.points, context: ctx(g) })),
    game_stolen_win: wins.map((g) => ({ franchiseId: g.franchiseId, value: g.points, context: ctx(g) })),
    game_shootout: perGame.map((g) => ({ franchiseId: g.franchiseId, value: round2(g.points + g.opponentPoints), context: ctx(g, { matchup: true }) })),
    game_snoozer: perGame.map((g) => ({ franchiseId: g.franchiseId, value: round2(g.points + g.opponentPoints), context: ctx(g, { matchup: true }) })),
  };
  const out = new Map<string, LeaderboardEntry[]>();
  for (const def of SINGLE_GAME_RECORDS) out.set(def.key, rankTop(pick[def.key] ?? [], def.direction, n));
  return out;
}

export interface ComputedRecordDefinition {
  key: string;
  title: string;
  description: string;
  direction: "asc" | "desc";
  shame: boolean;
  /** Which Hall of Fame section the card sits in. */
  section: "career" | "playoffs";
}

const MIN_PLAYOFF_GAMES_FOR_RUN = 3;
/** The "worst" career records only count managers with this many
 * included seasons, so a one-season manager isn't ranked against full careers. */
const MIN_SEASONS_FOR_CAREER_LOWS = 2;

/**
 * Season and career records with no stored row in record_results: ranked
 * at build time from the same completed-season games as the stored ones.
 */
export const COMPUTED_RECORDS: ComputedRecordDefinition[] = [
  { key: "career_most_points", title: "Most Career Points", description: `Most regular-season points across every included season. Needs at least ${MIN_GAMES_FOR_WIN_PCT} games.`, direction: "desc", shame: false, section: "career" },
  { key: "career_fewest_points", title: "Fewest Career Points", description: `Fewest regular-season points across every included season. Needs at least ${MIN_SEASONS_FOR_CAREER_LOWS} seasons.`, direction: "asc", shame: true, section: "career" },
  { key: "alltime_worst_win_percentage", title: "Worst All-Time Win Percentage", description: `Lowest regular-season win percentage. Needs at least ${MIN_SEASONS_FOR_CAREER_LOWS} seasons; a tie counts as half a win.`, direction: "asc", shame: true, section: "career" },
  { key: "alltime_lowest_scoring_playoff_run", title: "Lowest Scoring Playoff Run", description: `Fewest winners-bracket points in one postseason, among runs of at least ${MIN_PLAYOFF_GAMES_FOR_RUN} games.`, direction: "asc", shame: true, section: "playoffs" },
];

/** Top-N for each COMPUTED_RECORDS key, from completed seasons only. */
export function computedLeaderboards(completedGames: TeamWeekResult[], n = 5): Map<string, LeaderboardEntry[]> {
  const regular = completedGames.filter((g) => !g.isPlayoff);
  const playoff = completedGames.filter((g) => g.isPlayoff);
  const careers = careerRecords(completedGames);

  const careerPoints = new Map<string, number>();
  for (const g of regular) careerPoints.set(g.franchiseId, (careerPoints.get(g.franchiseId) ?? 0) + g.points);
  const seasons = new Map<string, Set<number>>();
  for (const g of regular) seasons.set(g.franchiseId, (seasons.get(g.franchiseId) ?? new Set<number>()).add(g.seasonYear));
  const hasSeasons = (id: string) => (seasons.get(id)?.size ?? 0) >= MIN_SEASONS_FOR_CAREER_LOWS;
  const pointRows: Candidate[] = careers
    .filter((c) => c.games >= MIN_GAMES_FOR_WIN_PCT)
    .map((c) => ({ franchiseId: c.franchiseId, value: careerPoints.get(c.franchiseId) ?? 0, context: { games: c.games } }));

  const runs = new Map<string, { franchiseId: string; seasonYear: number; points: number; games: number }>();
  for (const g of playoff) {
    const key = `${g.franchiseId}|${g.seasonYear}`;
    const run = runs.get(key) ?? { franchiseId: g.franchiseId, seasonYear: g.seasonYear, points: 0, games: 0 };
    run.points += g.points;
    run.games += 1;
    runs.set(key, run);
  }
  const runRows: Candidate[] = [...runs.values()]
    .filter((r) => r.games >= MIN_PLAYOFF_GAMES_FOR_RUN)
    .map((r) => ({ franchiseId: r.franchiseId, value: r.points, context: { seasonYear: r.seasonYear, games: r.games } }));

  const winPctRows: Candidate[] = careers
    .filter((c) => hasSeasons(c.franchiseId))
    .map((c) => ({ franchiseId: c.franchiseId, value: c.winPct, context: { wins: c.wins, losses: c.losses, ties: c.ties, games: c.games } }));

  const boards = new Map<string, LeaderboardEntry[]>();
  boards.set("career_most_points", rankTop(pointRows, "desc", n));
  boards.set("career_fewest_points", rankTop(pointRows.filter((r) => hasSeasons(r.franchiseId)), "asc", n));
  boards.set("alltime_worst_win_percentage", rankTop(winPctRows, "asc", n));
  boards.set("alltime_lowest_scoring_playoff_run", rankTop(runRows, "asc", n));
  return boards;
}

/**
 * Best/Worst drafter: the mean of a manager's yearly curved draft
 * report card (A+ = best draft of that season, F = worst). No
 * record_results row — ranked at build time like COMPUTED_RECORDS.
 */
export const DRAFTER_RECORDS: ComputedRecordDefinition[] = [
  { key: "career_best_drafter", title: "Best Drafter", description: "Average of each season's curved draft report card (A+ best draft of the year, F worst). Needs at least 2 drafts.", direction: "desc", shame: false, section: "career" },
  { key: "career_worst_drafter", title: "Worst Drafter", description: "Average of each season's curved draft report card (A+ best draft of the year, F worst). Needs at least 2 drafts.", direction: "asc", shame: true, section: "career" },
];

/** Top-N for each DRAFTER_RECORDS key, from `drafterCareers` output.
 * Rows carry the mean percentile as value and the manager's draft count
 * and total VOE as context. */
export function drafterLeaderboards(careers: DrafterCareer[], n = 5): Map<string, LeaderboardEntry[]> {
  const rows: Candidate[] = careers.map((c) => ({
    franchiseId: c.franchiseId,
    value: c.meanPercentile,
    context: { drafts: c.drafts, draftVoe: c.totalVoe },
  }));
  const boards = new Map<string, LeaderboardEntry[]>();
  boards.set("career_best_drafter", rankTop(rows, "desc", n));
  boards.set("career_worst_drafter", rankTop(rows, "asc", n));
  return boards;
}
