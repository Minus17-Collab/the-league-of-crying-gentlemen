// @vitest-environment node
//
// Plan P4c: planNextSeason copies a locked season's settings into the
// row set for year + 1. Covers the plan's guard list: every copied
// column, the flag resets, no reused ids, and a schema-drift check that
// fails when database.types.ts gains a seasons column that hasn't been
// classified as copy, reset or generated.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "../../src/lib/supabase/database.types.ts";
import {
  planNextSeason,
  SEASON_COPY_COLUMNS,
  SEASON_GENERATED_COLUMNS,
  SEASON_RESET_COLUMNS,
} from "./next-season.ts";

type SeasonRow = Database["public"]["Tables"]["seasons"]["Row"];
type RosterSlotRow = Database["public"]["Tables"]["roster_slots"]["Row"];
type ScoringRuleRow = Database["public"]["Tables"]["scoring_rules"]["Row"];

const __dirname = dirname(fileURLToPath(import.meta.url));
const TYPES_FILE = join(__dirname, "../../src/lib/supabase/database.types.ts");

/** Column names of `table`'s Row type, read from the generated
 * database.types.ts — a migration that adds a column shows up here
 * immediately. Fields sit at 10-space indent inside `Row: {`. */
function rowColumns(table: string): string[] {
  const src = readFileSync(TYPES_FILE, "utf-8");
  const match = src.match(
    new RegExp(`${table}:\\s*\\{\\s*Row:\\s*\\{([\\s\\S]*?)\\n {8}\\}`),
  );
  if (!match) {
    throw new Error(`could not find ${table}.Row in database.types.ts`);
  }
  return [...match[1].matchAll(/^ {10}(\w+):/gm)]
    .map((m) => m[1])
    .sort();
}

const SEASON: SeasonRow = {
  id: "season-2026",
  year: 2026,
  league_id: "league-1",
  espn_league_id: "771894515",
  regular_weeks: 14,
  playoff_teams: 4,
  playoff_matchup_period_length: 1,
  draft_type: "SNAKE",
  keeper_count: 0,
  divisions: [
    { name: "East", size: 6 },
    { name: "West", size: 6 },
  ],
  is_locked: true,
  lock_pending_at: "2027-01-08T11:00:00.000Z",
  exclude_from_alltime: true,
  created_at: "2026-01-01T00:00:00.000Z",
};

const ROSTER_SLOTS: RosterSlotRow[] = [
  {
    id: "rs-qb",
    season_id: "season-2026",
    slot_code: "QB",
    eligible_positions: ["QB"],
    count: 1,
    is_starting_slot: true,
    sort_order: 0,
  },
  {
    id: "rs-be",
    season_id: "season-2026",
    slot_code: "BE",
    eligible_positions: ["QB", "RB", "WR", "TE", "K", "DST"],
    count: 6,
    is_starting_slot: false,
    sort_order: 8,
  },
];

const SCORING_RULES: ScoringRuleRow[] = [
  {
    id: "sr-pass-yd",
    season_id: "season-2026",
    stat_key: "pass_yd",
    points_per_unit: 0.04,
    flat_bonus: 0,
    min_value: null,
    max_value: null,
    position_filter: null,
    sort_order: 0,
  },
  {
    id: "sr-def-pa0",
    season_id: "season-2026",
    stat_key: "def_pa_0",
    points_per_unit: 0,
    flat_bonus: 5,
    min_value: 0,
    max_value: 0,
    position_filter: ["DST"],
    sort_order: 33,
  },
];

function plan() {
  return planNextSeason({
    season: SEASON,
    rosterSlots: ROSTER_SLOTS,
    scoringRules: SCORING_RULES,
  });
}

describe("planNextSeason", () => {
  it("copies every format column and bumps the year", () => {
    const { season } = plan();
    expect(season.year).toBe(2027);
    for (const column of SEASON_COPY_COLUMNS) {
      expect(season[column]).toEqual(SEASON[column]);
    }
  });

  it("resets the lock and all-time flags on the new season", () => {
    const { season } = plan();
    expect(season.is_locked).toBe(false);
    expect(season.lock_pending_at).toBeNull();
    // The source row is excluded (the 2023 carve-out); the copy must not
    // inherit that — a new season always counts toward all-time records.
    expect(season.exclude_from_alltime).toBe(false);
  });

  it("mints a fresh season id, points children at it, and reuses no ids", () => {
    const p = plan();
    expect(p.season.id).toBeTruthy();
    expect(p.season.id).not.toBe(SEASON.id);
    for (const row of [...p.rosterSlots, ...p.scoringRules]) {
      expect(row.season_id).toBe(p.season.id);
      expect("id" in row).toBe(false);
    }
  });

  it("copies every child column except id and season_id", () => {
    const p = plan();
    const sources = {
      roster_slots: { planned: p.rosterSlots, source: ROSTER_SLOTS },
      scoring_rules: { planned: p.scoringRules, source: SCORING_RULES },
    };
    for (const { planned, source } of Object.values(sources)) {
      for (let i = 0; i < planned.length; i += 1) {
        const expected: Record<string, unknown> = { ...source[i] };
        delete expected.id;
        delete expected.season_id;
        const actual: Record<string, unknown> = { ...planned[i] };
        delete actual.season_id;
        expect(actual).toEqual(expected);
      }
    }
  });

  it("classifies every seasons column as copy, reset or generated", () => {
    const classified = [
      ...SEASON_COPY_COLUMNS,
      ...SEASON_RESET_COLUMNS,
      ...SEASON_GENERATED_COLUMNS,
    ].sort();
    expect(classified).toEqual(rowColumns("seasons"));
  });

  it("child rows carry every non-identity column", () => {
    const p = plan();
    for (const [table, rows] of [
      ["roster_slots", p.rosterSlots],
      ["scoring_rules", p.scoringRules],
    ] as const) {
      const expected = rowColumns(table).filter(
        (c) => c !== "id" && c !== "season_id",
      );
      const actual = Object.keys(rows[0])
        .filter((k) => k !== "season_id")
        .sort();
      expect(actual).toEqual(expected);
    }
  });
});
