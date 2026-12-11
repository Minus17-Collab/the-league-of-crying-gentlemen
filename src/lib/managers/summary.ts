/**
 * Pure helpers for the Managers pages. No Supabase access here, so each
 * rule is unit-tested on its own (see summary.test.ts).
 */

export interface PlayoffGame {
  home_team_id: string;
  away_team_id: string;
  home_score: number | null;
  away_score: number | null;
  playoff_bracket: string | null;
}

/** A playoff win counts only in the winners bracket, the same scope as the
 * Playoff Trips accolade. Consolation-bracket wins are not playoff wins. */
export function isWinnersBracketWin(m: PlayoffGame, teamIds: ReadonlySet<string>): boolean {
  if (m.playoff_bracket !== "winners") return false;
  if (m.home_score == null || m.away_score == null) return false;
  if (teamIds.has(m.home_team_id)) return m.home_score > m.away_score;
  if (teamIds.has(m.away_team_id)) return m.away_score > m.home_score;
  return false;
}

/** Every player tied for the most starts, sorted by name. The owner decided
 * on 2026-12-11 that a tie shows all tied players. */
export function pickFavorites(
  startsByPlayer: ReadonlyMap<string, number>,
  nameOf: (playerId: string) => string,
): string[] {
  let top = 0;
  for (const starts of startsByPlayer.values()) top = Math.max(top, starts);
  if (top === 0) return [];
  return [...startsByPlayer.entries()]
    .filter(([, starts]) => starts === top)
    .map(([id]) => id)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
}

export interface TeamSeasonTotals {
  wins: number | null;
  losses: number | null;
  ties: number | null;
  final_rank: number | null;
}

export interface CareerTotals {
  wins: number;
  losses: number;
  ties: number;
  titles: number;
  bestFinish: number | null;
}

export function careerTotals(teams: readonly TeamSeasonTotals[]): CareerTotals {
  const totals: CareerTotals = { wins: 0, losses: 0, ties: 0, titles: 0, bestFinish: null };
  for (const t of teams) {
    totals.wins += t.wins ?? 0;
    totals.losses += t.losses ?? 0;
    totals.ties += t.ties ?? 0;
    if (t.final_rank != null) {
      if (t.final_rank === 1) totals.titles += 1;
      totals.bestFinish =
        totals.bestFinish == null ? t.final_rank : Math.min(totals.bestFinish, t.final_rank);
    }
  }
  return totals;
}

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function formatRecord(r: { wins: number; losses: number; ties: number }): string {
  return `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ""}`;
}
