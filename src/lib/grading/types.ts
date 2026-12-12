/**
 * Shared types for draft grading (see AGENTS.md Phase 3.5.2 / ROADMAP.md
 * "Draft grading"). Mirrors the shape of `lib/scoring/types.ts` — plain
 * data in, plain data out, no I/O.
 */

/** One draft pick with enough context to grade it. */
export interface GradablePick {
  draftPickId: string;
  seasonId: string;
  round: number;
  overallPick: number;
  /** Total fantasy points the drafted player scored that season, from
   * stored `lineup_entries.points` — or, for a drafted player never on
   * a league roster that season (no lineup rows at all), from
   * `data/history/no-roster-points.json` via `resolveSeasonPoints`.
   * Null only when neither source has points. Never computed here —
   * see AGENTS.md "Scoring is data, never code". */
  seasonPoints: number | null;
  /** Preseason market ADP for this player, from an external source
   * (Fantasy Football Calculator). Null when the player could not be
   * matched by name — never guessed. */
  adpAtPick: number | null;
  /** Roster position of the drafted player (`players.position`: one of
   * QB, RB, WR, TE, K, DST). Null when the pick has no player record —
   * such picks are never graded and occupy no positional slot.
   * The Regrade's expected-value curve is per (position, draft slot):
   * QB1 is compared to other QB1s, not to the whole draft class. */
  position: string | null;
}

export interface RegradeResult {
  draftPickId: string;
  expectedPoints: number | null;
  voe: number | null;
  regradeGrade: string | null;
  regradeRank: number | null;
}

export interface DraftNightResult {
  draftPickId: string;
  reachValue: number | null;
  draftNightGrade: string | null;
}
