/**
 * Plan P4c: build the row set for the season that follows a locked one.
 *
 * Pure — takes the locked season's row plus its roster_slots and
 * scoring_rules rows and returns the rows to insert for year + 1.
 * scripts/lock-season.ts (--confirm and --create-next-only) performs the
 * inserts and rolls back the new season row if a child insert fails.
 *
 * The new season's id is generated client-side so the child rows can
 * point at it explicitly — the same players/player_external_ids pairing
 * rule as F-10: never rely on insert-return ordering.
 */

import { randomUUID } from "node:crypto";
import type { Database } from "../../src/lib/supabase/database.types.ts";

type SeasonRow = Database["public"]["Tables"]["seasons"]["Row"];
type SeasonInsert = Database["public"]["Tables"]["seasons"]["Insert"];
type RosterSlotRow = Database["public"]["Tables"]["roster_slots"]["Row"];
type RosterSlotInsert = Database["public"]["Tables"]["roster_slots"]["Insert"];
type ScoringRuleRow = Database["public"]["Tables"]["scoring_rules"]["Row"];
type ScoringRuleInsert = Database["public"]["Tables"]["scoring_rules"]["Insert"];

/**
 * seasons columns the next season inherits verbatim: the league's format
 * (regular/playoff structure, draft style, keeper count, divisions) and
 * which ESPN league feeds it.
 *
 * next-season.test.ts fails if database.types.ts gains a seasons column
 * that isn't in exactly one of these three lists — a new column must be
 * classified here deliberately instead of being copied or dropped by
 * default.
 */
export const SEASON_COPY_COLUMNS = [
  "league_id",
  "espn_league_id",
  "regular_weeks",
  "playoff_teams",
  "playoff_matchup_period_length",
  "draft_type",
  "keeper_count",
  "divisions",
] as const;

/** seasons columns reset on the new row: a fresh season starts unlocked,
 * not awaiting a lock, and counts toward all-time records. */
export const SEASON_RESET_COLUMNS = [
  "is_locked",
  "lock_pending_at",
  "exclude_from_alltime",
] as const;

/** seasons columns whose value the new row gets fresh, not from the
 * source row: a new id, the DB's created_at default, and
 * year = source.year + 1. */
export const SEASON_GENERATED_COLUMNS = ["id", "created_at", "year"] as const;

export interface NextSeasonPlan {
  /** `id` is always generated client-side (see the file header). */
  season: SeasonInsert & { id: string; year: number };
  rosterSlots: RosterSlotInsert[];
  scoringRules: ScoringRuleInsert[];
}

/**
 * Rows to insert for `source.season.year + 1`: the season row with the
 * copied settings and reset flags, then every roster slot and scoring
 * rule copied except `id` (the DB mints new ones) and `season_id`
 * (pointed at the new season row). Child rows copy dynamically — any
 * column a later migration adds to roster_slots/scoring_rules is carried
 * over automatically.
 */
export function planNextSeason(source: {
  season: SeasonRow;
  rosterSlots: RosterSlotRow[];
  scoringRules: ScoringRuleRow[];
}): NextSeasonPlan {
  const { season } = source;
  const seasonId = randomUUID();
  return {
    season: {
      id: seasonId,
      year: season.year + 1,
      league_id: season.league_id,
      espn_league_id: season.espn_league_id,
      regular_weeks: season.regular_weeks,
      playoff_teams: season.playoff_teams,
      playoff_matchup_period_length: season.playoff_matchup_period_length,
      draft_type: season.draft_type,
      keeper_count: season.keeper_count,
      divisions: season.divisions,
      is_locked: false,
      lock_pending_at: null,
      exclude_from_alltime: false,
    },
    rosterSlots: source.rosterSlots.map((slot) => {
      const row: RosterSlotInsert = { ...slot, season_id: seasonId };
      delete row.id;
      return row;
    }),
    scoringRules: source.scoringRules.map((rule) => {
      const row: ScoringRuleInsert = { ...rule, season_id: seasonId };
      delete row.id;
      return row;
    }),
  };
}
