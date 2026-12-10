/**
 * Accolades: counts of how often each manager did something worth
 * bragging (or crying) about. Pure, no I/O: the data layer
 * (src/lib/data/accolades.ts) gathers the inputs.
 */
import type { TeamWeekResult } from "@/lib/records/types";

export type AccoladeKey = "titles" | "finals" | "playoffs" | "topDog" | "cryingTowel" | "toiletBowl";

export interface AccoladeDefinition {
  key: AccoladeKey;
  icon: string;
  title: string;
  /** One line, shown on the Hall of Fame card and as the badge tooltip. */
  description: string;
  /** Glory or shame: decides gold or burgundy styling. */
  shame: boolean;
}

/** Display order, glory first. */
export const ACCOLADES: AccoladeDefinition[] = [
  { key: "titles", icon: "🏆", title: "Championships", description: "League titles won.", shame: false },
  { key: "finals", icon: "🎖️", title: "Finals Appearances", description: "Made the championship game.", shame: false },
  { key: "playoffs", icon: "🎟️", title: "Playoff Trips", description: "Seasons in the winners bracket.", shame: false },
  { key: "topDog", icon: "🐶", title: "Top Dog Weeks", description: "Weeks as the league's highest scorer (regular season).", shame: false },
  { key: "cryingTowel", icon: "😭", title: "Crying Towels", description: "Weeks as the league's lowest scorer (regular season).", shame: true },
  { key: "toiletBowl", icon: "🚽", title: "Toilet Bowls", description: "Seasons finished dead last.", shame: true },
];

export type AccoladeCounts = Record<AccoladeKey, number>;

export function emptyCounts(): AccoladeCounts {
  return { titles: 0, finals: 0, playoffs: 0, topDog: 0, cryingTowel: 0, toiletBowl: 0 };
}

/**
 * Weeks as the top and bottom scorer, from regular-season games. Each
 * game appears once per side (see TeamWeekResult), so a week's field is
 * every row for that season and week. Ties share the honor.
 */
export function weeklyExtremes(games: TeamWeekResult[]): {
  topDog: Map<string, number>;
  cryingTowel: Map<string, number>;
} {
  const byWeek = new Map<string, TeamWeekResult[]>();
  for (const g of games) {
    if (g.isPlayoff) continue;
    const key = `${g.seasonYear}|${g.week}`;
    const list = byWeek.get(key) ?? [];
    list.push(g);
    byWeek.set(key, list);
  }
  const topDog = new Map<string, number>();
  const cryingTowel = new Map<string, number>();
  const bump = (m: Map<string, number>, id: string) => m.set(id, (m.get(id) ?? 0) + 1);
  for (const list of byWeek.values()) {
    if (list.length < 2) continue;
    const max = Math.max(...list.map((g) => g.points));
    const min = Math.min(...list.map((g) => g.points));
    for (const id of new Set(list.filter((g) => g.points === max).map((g) => g.franchiseId))) bump(topDog, id);
    for (const id of new Set(list.filter((g) => g.points === min).map((g) => g.franchiseId))) bump(cryingTowel, id);
  }
  return { topDog, cryingTowel };
}

export interface SeasonOutcome {
  year: number;
  /** Franchise that won the title, if the season is decided. */
  championId: string | null;
  /** Both teams in the championship game. */
  finalistIds: string[];
  /** Every team that played in the winners bracket. */
  playoffIds: string[];
  /** Team(s) with the worst final rank. */
  lastPlaceIds: string[];
}

/** Per-franchise accolade counts. */
export function countAccolades(
  seasons: SeasonOutcome[],
  weekly: ReturnType<typeof weeklyExtremes>,
): Map<string, AccoladeCounts> {
  const out = new Map<string, AccoladeCounts>();
  const add = (id: string, key: AccoladeKey, n = 1) => {
    const c = out.get(id) ?? emptyCounts();
    c[key] += n;
    out.set(id, c);
  };
  for (const s of seasons) {
    if (s.championId) add(s.championId, "titles");
    for (const id of new Set(s.finalistIds)) add(id, "finals");
    for (const id of new Set(s.playoffIds)) add(id, "playoffs");
    for (const id of new Set(s.lastPlaceIds)) add(id, "toiletBowl");
  }
  for (const [id, n] of weekly.topDog) add(id, "topDog", n);
  for (const [id, n] of weekly.cryingTowel) add(id, "cryingTowel", n);
  return out;
}
