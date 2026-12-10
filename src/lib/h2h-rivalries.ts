import type { HeadToHeadRow } from "@/lib/data/league";

/** One pair of managers and their regular-season series, from A's side. */
export interface Rivalry {
  aId: string;
  aName: string;
  bId: string;
  bName: string;
  games: number;
  aWins: number;
  bWins: number;
  ties: number;
  aPoints: number;
  bPoints: number;
}

/** Every pair of managers in `rows` that has played at least once, listed
 * once each (A is the manager whose name sorts first). */
export function rivalries(rows: HeadToHeadRow[]): Rivalry[] {
  const byId = new Map(rows.map((r) => [r.franchiseId, r]));
  const out: Rivalry[] = [];
  const seen = new Set<string>();
  for (const a of rows) {
    for (const [bId, cell] of a.cells) {
      const b = byId.get(bId);
      if (!b) continue;
      // List each pair once, from the side whose name sorts first.
      const cmp = a.managerName.localeCompare(b.managerName);
      if (cmp > 0 || (cmp === 0 && a.franchiseId > b.franchiseId)) continue;
      const key = [a.franchiseId, bId].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      const games = cell.wins + cell.losses + cell.ties;
      if (games === 0) continue;
      out.push({
        aId: a.franchiseId,
        aName: a.managerName,
        bId,
        bName: b.managerName,
        games,
        aWins: cell.wins,
        bWins: cell.losses,
        ties: cell.ties,
        aPoints: cell.pointsFor,
        bPoints: cell.pointsAgainst,
      });
    }
  }
  return out;
}

/** The same series seen from the other manager's side. */
export function flip(r: Rivalry): Rivalry {
  return {
    aId: r.bId,
    aName: r.bName,
    bId: r.aId,
    bName: r.aName,
    games: r.games,
    aWins: r.bWins,
    bWins: r.aWins,
    ties: r.ties,
    aPoints: r.bPoints,
    bPoints: r.aPoints,
  };
}

/** A's share of the series, ties counting half. 0.5 when unplayed. */
export function shareOf(wins: number, losses: number, ties: number): number {
  const games = wins + losses + ties;
  return games === 0 ? 0.5 : (wins + ties / 2) / games;
}

/** A short trash-talk verdict on the series, from A's side. The strong
 * labels need at least three meetings, so one game can't "own" anyone. */
export function verdict(aWins: number, bWins: number, ties: number): string {
  const games = aWins + bWins + ties;
  if (games === 0) return "Never met";
  const share = shareOf(aWins, bWins, ties);
  const strong = games >= 3;
  if (share === 0.5) return "Dead even";
  if (share > 0.5) {
    if (strong && share === 1) return "Owns them";
    if (strong && share >= 0.7) return "Has their number";
    return "Has the edge";
  }
  if (strong && share === 0) return "Owned";
  if (strong && share <= 0.3) return "Can't figure them out";
  return "Trails";
}

const MIN_GAMES = 4;

export interface RivalryHighlights {
  mostPlayed?: Rivalry;
  closest?: Rivalry;
  mostLopsided?: Rivalry;
}

/**
 * Three headline rivalries. `closest` and `mostLopsided` need at least
 * four meetings so a single game can't win either. `mostLopsided` is
 * returned from the winner's side.
 */
export function highlights(list: Rivalry[]): RivalryHighlights {
  const byGames = (a: Rivalry, b: Rivalry) => b.games - a.games;
  const gap = (r: Rivalry) => Math.abs(r.aWins - r.bWins);
  const enough = list.filter((r) => r.games >= MIN_GAMES);

  const mostPlayed = [...list].sort((a, b) => byGames(a, b) || gap(a) - gap(b))[0];
  const closest = [...enough].sort((a, b) => gap(a) - gap(b) || byGames(a, b))[0];
  const lop = [...enough].sort(
    (a, b) => gap(b) / b.games - gap(a) / a.games || byGames(a, b),
  )[0];
  const mostLopsided = lop && lop.bWins > lop.aWins ? flip(lop) : lop;
  return { mostPlayed, closest, mostLopsided };
}

/** "Brent Morgan" -> "Brent M." for tight column headers. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts[0]} ${parts[parts.length - 1][0]?.toUpperCase() ?? ""}.`;
}
