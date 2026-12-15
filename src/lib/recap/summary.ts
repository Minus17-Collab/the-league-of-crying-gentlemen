/**
 * Pure helpers for the weekly recap pages (src/app/recap/[year]/[week]).
 * No Supabase access here, so each rule is unit-tested on its own
 * (see summary.test.ts).
 *
 * Every number below comes from values already stored in the database
 * (matchup scores, lineup_entries.points) -- sums and comparisons only,
 * never recomputed fantasy scoring (AGENTS.md: "Scoring is data, never
 * code").
 */

/** One stored matchup row, normalized for the helpers below. */
export interface RecapSeasonGame {
  week: number;
  isFinal: boolean;
  isPlayoff: boolean;
  homeFranchiseId: string | null;
  awayFranchiseId: string | null;
  homeScore: number;
  awayScore: number;
}

export interface RecapRecord {
  wins: number;
  losses: number;
  ties: number;
}

/**
 * A franchise's regular-season record after week `week`: final,
 * non-playoff games with week <= `week` only. Ties count as ties;
 * playoff games never move the shown record, and a still-live game is
 * not a real 0-0 tie (ESPN reports in-progress games as 0-0).
 */
export function recordAfterWeek(
  games: readonly RecapSeasonGame[],
  franchiseId: string,
  week: number,
): RecapRecord {
  let wins = 0;
  let losses = 0;
  let ties = 0;
  for (const g of games) {
    if (!g.isFinal || g.isPlayoff || g.week > week) continue;
    const isHome = g.homeFranchiseId === franchiseId;
    if (!isHome && g.awayFranchiseId !== franchiseId) continue;
    const mine = isHome ? g.homeScore : g.awayScore;
    const theirs = isHome ? g.awayScore : g.homeScore;
    if (mine > theirs) wins += 1;
    else if (mine < theirs) losses += 1;
    else ties += 1;
  }
  return { wins, losses, ties };
}

/** One stored lineup_entries row, already joined with the player. */
export interface RecapLineupEntry {
  teamId: string;
  playerId: string;
  playerName: string;
  position: string;
  isStarter: boolean;
  slotCode: string;
  points: number | null;
}

/**
 * The week's highest-scoring STARTER. Bench rows never qualify even when
 * they outscore every starter; null points are skipped. Ties go to the
 * first name alphabetically (localeCompare, the same ordering the rest
 * of the site sorts names by) so the pick is stable and deterministic.
 */
export function topStarter(entries: readonly RecapLineupEntry[]): RecapLineupEntry | null {
  let best: RecapLineupEntry | null = null;
  for (const e of entries) {
    if (!e.isStarter || e.points == null) continue;
    if (
      best == null ||
      e.points > (best.points ?? -Infinity) ||
      (e.points === best.points && e.playerName.localeCompare(best.playerName) < 0)
    ) {
      best = e;
    }
  }
  return best;
}

export interface BenchSummary {
  /** Total points left on the bench (non-starter, non-IR). */
  points: number;
  /** The bench's highest-scoring player, or null when none scored. */
  best: RecapLineupEntry | null;
}

/**
 * Points left on the bench: non-starter rows, excluding the IR slot
 * (slot_code "IR" -- injured players aren't a start/sit mistake). Null
 * points count as 0 in the sum and never win "best".
 */
export function benchPoints(entries: readonly RecapLineupEntry[]): BenchSummary {
  let points = 0;
  let best: RecapLineupEntry | null = null;
  for (const e of entries) {
    if (e.isStarter || e.slotCode === "IR") continue;
    points += e.points ?? 0;
    if (
      e.points != null &&
      (best == null ||
        e.points > (best.points ?? -Infinity) ||
        (e.points === best.points && e.playerName.localeCompare(best.playerName) < 0))
    ) {
      best = e;
    }
  }
  return { points, best };
}

/**
 * The lowest score any side posted in a final game this week -- the
 * "Lowest score" award. Non-final rows are ignored entirely, so a live
 * 0-0 game is never the lowest.
 */
export function lowestScore(
  games: readonly RecapSeasonGame[],
): { franchiseId: string; score: number } | null {
  let lowest: { franchiseId: string; score: number } | null = null;
  for (const g of games) {
    if (!g.isFinal) continue;
    for (const [franchiseId, score] of [
      [g.homeFranchiseId, g.homeScore],
      [g.awayFranchiseId, g.awayScore],
    ] as const) {
      if (franchiseId == null) continue;
      if (lowest == null || score < lowest.score) lowest = { franchiseId, score };
    }
  }
  return lowest;
}

/**
 * Display order for a week's matchup cards: winners-bracket games first
 * in playoff weeks. The sort is stable, so a regular week (no brackets)
 * keeps its input order untouched, as do games within each group.
 */
export function orderMatchups<T extends { playoffBracket: string | null }>(
  matchups: readonly T[],
): T[] {
  return [...matchups].sort(
    (a, b) => Number(b.playoffBracket === "winners") - Number(a.playoffBracket === "winners"),
  );
}

/**
 * Previous/next recap links: the nearest weeks on each side of `week`
 * that exist in `weeks` (the all-final weeks from getSeasonWeeks). Ends
 * return null so the page can render disabled text instead of a link.
 */
export function weekNav(
  weeks: readonly number[],
  week: number,
): { prev: number | null; next: number | null } {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  return {
    prev: sorted.filter((w) => w < week).pop() ?? null,
    next: sorted.find((w) => w > week) ?? null,
  };
}
