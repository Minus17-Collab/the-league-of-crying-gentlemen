/**
 * One implementation of the season-pool rule shared by
 * scripts/compute-records.mjs and src/lib/data/records.ts:
 *
 * a season is regular-complete once it is locked, or once it has at least
 * one matchup in week `regular_weeks` and every matchup in weeks up to
 * `regular_weeks` is final with both scores present. Season-total records
 * use regular-season games from regular-complete seasons, but use playoff
 * games only from locked seasons.
 *
 * Keep this module free of runtime imports and non-erasable TypeScript
 * syntax: Node's type stripping imports it directly from the script.
 */

import type { TeamWeekResult } from "./types";

export interface PoolSeason {
  id: string;
  year: number;
  is_locked: boolean;
  regular_weeks: number;
}

export interface PoolMatchup {
  season_id: string;
  week: number;
  is_final: boolean;
  home_score: number | null;
  away_score: number | null;
}

export interface PoolYears {
  regularCompleteYears: Set<number>;
  lockedYears: Set<number>;
}

/** True when every regular-season matchup in an unlocked season is final,
 * or immediately when the season is locked. `matchups` must already be
 * limited to `season`'s rows. */
export function isRegularComplete(season: PoolSeason, matchups: readonly PoolMatchup[]): boolean {
  if (season.is_locked) return true;
  const regular = matchups.filter((m) => m.week <= season.regular_weeks);
  if (!regular.some((m) => m.week === season.regular_weeks)) return false;
  return regular.every((m) => m.is_final && m.home_score != null && m.away_score != null);
}

/** Compute the record pools for already-included seasons (the caller filters
 * `exclude_from_alltime`). Matchups carry `season_id`; rows belonging to one
 * season never affect another season's completeness. */
export function poolYears(seasons: readonly PoolSeason[], matchups: readonly PoolMatchup[]): PoolYears {
  const matchupsBySeasonId = new Map<string, PoolMatchup[]>();
  for (const matchup of matchups) {
    const rows = matchupsBySeasonId.get(matchup.season_id);
    if (rows) rows.push(matchup);
    else matchupsBySeasonId.set(matchup.season_id, [matchup]);
  }

  const regularCompleteYears = new Set<number>();
  const lockedYears = new Set<number>();
  for (const season of seasons) {
    if (season.is_locked) lockedYears.add(season.year);
    if (isRegularComplete(season, matchupsBySeasonId.get(season.id) ?? [])) {
      regularCompleteYears.add(season.year);
    }
  }
  return { regularCompleteYears, lockedYears };
}

/** Filter already-normalized final, non-consolation games into the
 * season-total pool. Input order is preserved. */
export function seasonTotalGames(games: readonly TeamWeekResult[], years: PoolYears): TeamWeekResult[] {
  return games.filter((g) =>
    g.isPlayoff ? years.lockedYears.has(g.seasonYear) : years.regularCompleteYears.has(g.seasonYear),
  );
}
