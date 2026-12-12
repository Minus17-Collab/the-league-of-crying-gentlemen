import { z } from "zod";

/**
 * Fallback season points for drafted players who were never on a
 * league roster in their draft season — dropped before week 1, or a
 * drop the transactions table missed — so they have no
 * `lineup_entries` rows at all and nothing sums. Owner decision
 * 2026-12-12 (D1b): grade them on what they actually scored that
 * season; 0 is a real score. Data lives in
 * `data/history/no-roster-points.json`.
 *
 * Pure — no I/O (the caller reads the file). Loaded by plain Node too
 * (scripts/compute-draft-grades.mjs imports this file through type
 * stripping) — keep it free of enums, namespaces and `@/` imports.
 */

const noRosterEntrySchema = z.object({
  name: z.string(),
  points: z.number().finite().nonnegative(),
});

/** Schema for `data/history/no-roster-points.json`: `seasons` keys are
 * season-year strings, inner keys are `players.id`, `name` is for
 * human readers of the file only. */
export const noRosterPointsFileSchema = z.object({
  source: z.string(),
  seasons: z.record(z.string(), z.record(z.string(), noRosterEntrySchema)),
});

/** Parse the no-roster-points file into year -> playerId -> points.
 * Throws on any shape violation (zod) — negative or non-finite points
 * included — or on a season key that is not a 4-digit year. */
export function parseNoRosterPoints(
  json: unknown,
): Map<number, Map<string, number>> {
  const parsed = noRosterPointsFileSchema.parse(json);
  const byYear = new Map<number, Map<string, number>>();
  for (const [yearKey, players] of Object.entries(parsed.seasons)) {
    if (!/^\d{4}$/.test(yearKey)) {
      throw new Error(`no-roster-points.json: invalid season key "${yearKey}"`);
    }
    const pointsByPlayerId = new Map<string, number>();
    for (const [playerId, entry] of Object.entries(players)) {
      pointsByPlayerId.set(playerId, entry.points);
    }
    byYear.set(Number(yearKey), pointsByPlayerId);
  }
  return byYear;
}

export type SeasonPointsSource = "lineup" | "no-roster-file" | "missing";

export interface ResolvedSeasonPoints {
  points: number | null;
  source: SeasonPointsSource;
}

/**
 * A drafted player's season points for the Regrade. The no-roster
 * file is a fallback only: any `lineup_entries` row at all — even a
 * season of all-null points, i.e. data not yet backfilled — means the
 * lineup sum is used and the file is never consulted (exactly the
 * pre-D1b behaviour).
 *
 * - `lineupTotal`: summed `lineup_entries.points` for
 *   (player, season); undefined only when every row's points is null.
 * - `hasLineupRows`: whether any `lineup_entries` row exists for
 *   (player, season) at all.
 * - `fallback`: this file's points for (player, year), if listed.
 */
export function resolveSeasonPoints(args: {
  lineupTotal: number | undefined;
  hasLineupRows: boolean;
  fallback: number | undefined;
}): ResolvedSeasonPoints {
  if (args.hasLineupRows) {
    return { points: args.lineupTotal ?? null, source: "lineup" };
  }
  if (args.fallback !== undefined) {
    return { points: args.fallback, source: "no-roster-file" };
  }
  return { points: null, source: "missing" };
}
