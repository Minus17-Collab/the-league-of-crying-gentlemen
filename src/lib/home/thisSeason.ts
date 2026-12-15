/**
 * Pure helpers for the home page's "This season" section. No Supabase
 * access here, so each rule is unit-tested on its own
 * (see thisSeason.test.ts).
 *
 * This is also the ONE home of the league's standings order (R-03):
 * win percentage with a tie counting as half a win, then points for.
 * SortableStandings and the /history index both use `sortStandings`
 * from here instead of keeping private copies.
 */

/** Winning percentage with a tie counting as half a win. */
export function winPct(wins: number, losses: number, ties: number): number {
  const games = wins + losses + ties;
  return games === 0 ? 0 : (wins + ties / 2) / games;
}

/** The league's standings order: win % descending, then points for
 * descending. Exact ties keep their input order (Array.prototype.sort is
 * stable), the same as the copies this replaced. */
export function sortStandings<
  T extends { wins: number; losses: number; ties: number; pointsFor: number },
>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      winPct(b.wins, b.losses, b.ties) - winPct(a.wins, a.losses, a.ties) ||
      b.pointsFor - a.pointsFor,
  );
}

export interface WeekGame {
  week: number;
  isFinal: boolean;
}

/** The week the home page should feature: the LOWEST week that is not
 * entirely final. ESPN may create later playoff weeks early, so "highest
 * week with any matchup" would skip past the live one. When every week
 * is final the season is over but not yet locked -- show the last week. */
export function currentWeek(games: readonly WeekGame[]): number | null {
  const allFinalByWeek = new Map<number, boolean>();
  for (const g of games) {
    allFinalByWeek.set(g.week, (allFinalByWeek.get(g.week) ?? true) && g.isFinal);
  }
  const weeks = [...allFinalByWeek.keys()].sort((a, b) => a - b);
  return weeks.find((w) => allFinalByWeek.get(w) === false) ?? weeks[weeks.length - 1] ?? null;
}

export type GameStatus = "final" | "in_progress" | "upcoming";

export interface GameScore {
  homeScore: number | null;
  awayScore: number | null;
  isFinal: boolean;
}

/** ESPN reports an unplayed or in-progress game as 0-0 (or null), never
 * a real tie -- a non-final row is only ever in progress or upcoming. */
export function gameStatus(game: GameScore): GameStatus {
  if (game.isFinal) return "final";
  return (game.homeScore ?? 0) > 0 || (game.awayScore ?? 0) > 0 ? "in_progress" : "upcoming";
}

/** "final" only when every game in the week is final. */
export function weekStatus(games: readonly GameScore[]): GameStatus {
  if (games.every((g) => g.isFinal)) return "final";
  return games.some((g) => gameStatus(g) === "in_progress") ? "in_progress" : "upcoming";
}

/** Season lifecycle for the home page. "off" hides the This-season
 * section entirely: a locked season, or a placeholder season row with
 * no teams/matchups yet (the row created for the next year at lock
 * time). */
export function seasonPhase(input: {
  isLocked: boolean;
  teamCount: number;
  matchupCount: number;
}): "on" | "off" {
  const { isLocked, teamCount, matchupCount } = input;
  return isLocked || teamCount === 0 || matchupCount === 0 ? "off" : "on";
}

/** Label for a playoff week, derived from how far it is from the final.
 * The round count comes from the bracket size (ceil(log2(teams))), not
 * from which weeks have been played -- the same rule winnersRoundLabel
 * uses on /history/[year]. Returns null for regular-season weeks. */
export function playoffRoundLabel(
  week: number,
  regularWeeks: number,
  playoffTeams: number,
): string | null {
  if (week <= regularWeeks) return null;
  const round = week - regularWeeks;
  const totalRounds = Math.max(1, Math.ceil(Math.log2(Math.max(playoffTeams, 2))));
  const fromFinal = totalRounds - round;
  if (fromFinal <= 0) return "Championship";
  if (fromFinal === 1) return "Semifinals";
  return `Playoffs, round ${round}`;
}

/** Index of the "Playoff line" divider in the regular-season standings
 * card: after row `playoffTeams` while ESPN hasn't assigned seeds yet;
 * null as soon as any seed exists (the card then shows seeds instead of
 * ranks). */
export function playoffLineIndex(
  rows: readonly { playoffSeed: number | null }[],
  playoffTeams: number,
): number | null {
  return rows.some((r) => r.playoffSeed != null) ? null : playoffTeams;
}

/** H1b: the featured week is a playoff week whose games have no bracket
 * tag yet -- the sync stores them with playoff_bracket = null until it
 * assigns the bracket. is_playoff is unreliable here (false before the
 * sync fix, true after it), so only the bracket column decides. A week
 * with no games at all is empty, not untagged. */
export function playoffTagsMissing(
  weekGames: readonly { playoffBracket: string | null }[],
  week: number,
  regularWeeks: number,
): boolean {
  return (
    week > regularWeeks &&
    weekGames.length > 0 &&
    weekGames.every((g) => g.playoffBracket == null)
  );
}

/** "Lucas Grant" -> "Lucas" for the tight matchup rows. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** "Mon Dec 14, 1:04 AM ET" -- dates are stored UTC and displayed in US
 * Eastern, the NFL scheduling default (AGENTS.md conventions). */
export function formatSyncTime(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(d);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("month")} ${part("day")}, ${part("hour")}:${part("minute")} ${part("dayPeriod")} ET`;
}

/** Minimal shape of a winners-bracket game for playoffTeamStatus --
 * structurally compatible with a flattened PlayoffMatchup. */
export interface WinnersBracketGame {
  week: number;
  isFinal: boolean;
  homeFranchiseId: string | null;
  awayFranchiseId: string | null;
  homeScore: number | null;
  awayScore: number | null;
}

export interface EliminatedTeam {
  franchiseId: string;
  /** The week their title run ended. */
  weekOut: number;
  /** playoffRoundLabel of `weekOut`, e.g. "Playoffs, round 1". */
  round: string;
}

/** Splits a season's winners-bracket teams into "still alive" (playing
 * in `week`'s winners games and not beaten in a final game) and
 * "eliminated" (lost a final winners game, in `week` or earlier). When
 * the championship is final but the season is not locked yet, the losing
 * finalist moves to eliminated and only the champion stays alive.
 * `round` is the label of the week they went out. */
export function playoffTeamStatus(
  games: readonly WinnersBracketGame[],
  week: number,
  regularWeeks: number,
  playoffTeams: number,
): { alive: string[]; eliminated: EliminatedTeam[] } {
  const pool = new Set<string>();
  const alive = new Set<string>();
  const lossWeek = new Map<string, number>();
  for (const g of games) {
    for (const id of [g.homeFranchiseId, g.awayFranchiseId]) {
      if (id) pool.add(id);
    }
    if (g.week === week) {
      for (const id of [g.homeFranchiseId, g.awayFranchiseId]) {
        if (id) alive.add(id);
      }
    }
    if (
      g.isFinal &&
      g.homeScore != null &&
      g.awayScore != null &&
      g.homeScore !== g.awayScore
    ) {
      const loser = g.homeScore < g.awayScore ? g.homeFranchiseId : g.awayFranchiseId;
      if (loser && (lossWeek.get(loser) ?? Infinity) > g.week) {
        lossWeek.set(loser, g.week);
      }
    }
  }

  for (const id of lossWeek.keys()) alive.delete(id);

  const eliminated: EliminatedTeam[] = [...pool]
    .filter((id) => !alive.has(id))
    .map((franchiseId) => {
      const weekOut = lossWeek.get(franchiseId) ?? week - 1;
      return {
        franchiseId,
        weekOut,
        round: playoffRoundLabel(weekOut, regularWeeks, playoffTeams) ?? `Week ${weekOut}`,
      };
    })
    .sort((a, b) => b.weekOut - a.weekOut);

  return { alive: [...alive], eliminated };
}
