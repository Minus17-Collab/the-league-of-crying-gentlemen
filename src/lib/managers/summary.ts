/**
 * Pure helpers for the Managers pages: playoff-win scope, favorite-player
 * ties, career totals and ordinal formatting. No Supabase import — every
 * input is a plain row/value so these stay unit-testable (see
 * summary.test.ts).
 */

/** The `matchups` columns playoff-win counting reads. */
export interface BracketMatchup {
  home_team_id: string;
  away_team_id: string;
  home_score: number | null;
  away_score: number | null;
  playoff_bracket: string | null;
}

/**
 * True only when the matchup is a Winners Bracket game
 * (`playoff_bracket = 'winners'`, the same scope as the Playoff Trips
 * accolade), one of `teamIds` played in it, and that side's score is
 * strictly higher. Consolation brackets, unplayed games and ties never
 * count.
 */
export function isWinnersBracketWin(m: BracketMatchup, teamIds: ReadonlySet<string>): boolean {
  if (m.playoff_bracket !== "winners") return false;
  const homeIsUs = teamIds.has(m.home_team_id);
  const awayIsUs = teamIds.has(m.away_team_id);
  if (!homeIsUs && !awayIsUs) return false;
  if (m.home_score == null || m.away_score == null) return false;
  return homeIsUs ? m.home_score > m.away_score : m.away_score > m.home_score;
}

/**
 * Every player tied at the top start count, sorted by display name.
 * `nameOf` resolves a player id to its name so the sort is stable and
 * independent of id order. Empty input returns [].
 */
export function pickFavorites(
  starts: ReadonlyMap<string, number>,
  nameOf: (playerId: string) => string,
): string[] {
  if (starts.size === 0) return [];
  const top = Math.max(...starts.values());
  return [...starts.keys()]
    .filter((id) => starts.get(id) === top)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
}

/** The `teams` columns career totals are summed from. */
export interface CareerSeasonRow {
  wins: number | null;
  losses: number | null;
  ties: number | null;
  final_rank: number | null;
}

export interface CareerTotals {
  record: { wins: number; losses: number; ties: number };
  /** Seasons finished `final_rank = 1`. */
  titles: number;
  /** Best (lowest) final_rank across seasons; null when none has one. */
  bestFinish: number | null;
}

/** Career record, titles and best finish from one row per season. */
export function careerTotals(teams: readonly CareerSeasonRow[]): CareerTotals {
  const record = { wins: 0, losses: 0, ties: 0 };
  let titles = 0;
  let bestFinish: number | null = null;
  for (const t of teams) {
    record.wins += t.wins ?? 0;
    record.losses += t.losses ?? 0;
    record.ties += t.ties ?? 0;
    if (t.final_rank === 1) titles += 1;
    if (t.final_rank != null && (bestFinish == null || t.final_rank < bestFinish)) {
      bestFinish = t.final_rank;
    }
  }
  return { record, titles, bestFinish };
}

/** 1 -> "1st", 2 -> "2nd", ..., null -> "—". */
export function formatOrdinal(n: number | null): string {
  if (n == null) return "—";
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
