// @vitest-environment node
//
// Plan P3 acceptance test 1: fixture player-weeks (a QB, a K and a D/ST,
// covering pointsOverrides["16"] and the 0/1 defense band flags) recompute
// through computePoints to ESPN's appliedTotal, plus unit coverage of the
// fill orchestration helpers.
//
// Fixtures are REAL data: stat lines from data/history/boxscore-stats-2025.json
// (already restricted to mapped stat_keys, exactly what stat_lines holds) and
// ESPN's total from data/history/rosters-2025.json weekPoints. The 2025
// scoring config is identical to 2026's (scoring-diffs.json 2024_to_2025 is
// empty and every 2026 scoringItem in data/espn-raw/2026/settings.json
// matches), and rules-2026.json mirrors the seed-2026.mjs insert shape.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { computePoints } from "../../src/lib/scoring/engine.ts";
import type { StatLine } from "../../src/lib/scoring/types.ts";
import type { MatchupRow } from "../../src/lib/integrity/checks.ts";
import type { Database } from "../../src/lib/supabase/database.types.ts";
import {
  assertRuleCoverage,
  computeLineupPoints,
  runLineupPointsFill,
  starterSumMismatch,
  toScoringRule,
  type LineupEntryRow,
  type ScoringRuleRow,
  type StatLineRow,
} from "./lineup-points.ts";

interface PlayerWeekFixture {
  player: string;
  position: string;
  week: number;
  espnAppliedTotal: number;
  statLines: { stat_key: string; value: number }[];
}

function loadFixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      new URL(`./__fixtures__/p3/${name}`, import.meta.url),
      "utf8",
    ),
  ) as T;
}

const rulesFixture = loadFixture<{ rules: ScoringRuleRow[] }>(
  "rules-2026.json",
);
const rules = rulesFixture.rules.map(toScoringRule);

describe("P3 acceptance: real player-weeks recompute to ESPN's appliedTotal", () => {
  const fixtures: [string, string][] = [
    ["qb-brock-purdy-2025-w1.json", "Brock Purdy"],
    ["k-tyler-loop-2025-w1.json", "Tyler Loop"],
    ["dst-bills-2025-w1.json", "Bills D/ST"],
  ];

  for (const [file, label] of fixtures) {
    it(`${label} (${file})`, () => {
      const fx = loadFixture<PlayerWeekFixture>(file);
      const lines: StatLine[] = fx.statLines.map((l) => ({
        playerId: "p1",
        year: 2026,
        week: fx.week,
        statKey: l.stat_key,
        value: l.value,
        position: fx.position,
      }));
      const points = computePoints(lines, rules);
      expect(Math.abs(points - fx.espnAppliedTotal)).toBeLessThanOrEqual(0.005);
    });
  }
});

describe("toScoringRule", () => {
  it("maps the DB row shape to the engine's ScoringRule", () => {
    expect(
      toScoringRule({
        stat_key: "def_pa_0",
        points_per_unit: 5,
        flat_bonus: 0,
        min_value: null,
        max_value: null,
        position_filter: ["DST"],
      }),
    ).toEqual({
      statKey: "def_pa_0",
      pointsPerUnit: 5,
      flatBonus: 0,
      minValue: null,
      maxValue: null,
      positionFilter: ["DST"],
    });
  });
});

describe("assertRuleCoverage (M-05)", () => {
  it("accepts the real 2026 rule set", () => {
    expect(() => assertRuleCoverage(rulesFixture.rules)).not.toThrow();
  });

  it("throws and names every unmapped stat_key", () => {
    const bad: ScoringRuleRow[] = [
      {
        stat_key: "not_a_stat",
        points_per_unit: 1,
        flat_bonus: 0,
        min_value: null,
        max_value: null,
        position_filter: null,
      },
      {
        stat_key: "also_bad",
        points_per_unit: 1,
        flat_bonus: 0,
        min_value: null,
        max_value: null,
        position_filter: null,
      },
    ];
    expect(() => assertRuleCoverage(bad)).toThrow(/not_a_stat[\s\S]*also_bad/);
  });
});

describe("starterSumMismatch", () => {
  it("ignores float noise inside 0.01 and flags real diffs", () => {
    expect(starterSumMismatch(25.01, 25)).toBe(false);
    expect(starterSumMismatch(100, 100)).toBe(false);
    expect(starterSumMismatch(25.02, 25)).toBe(true);
    expect(starterSumMismatch(10, 12)).toBe(true);
  });
});

describe("computeLineupPoints", () => {
  const miniRules = [
    { statKey: "pass_yd", pointsPerUnit: 0.04, flatBonus: 0, minValue: null, maxValue: null, positionFilter: null },
    { statKey: "rush_td", pointsPerUnit: 6, flatBonus: 0, minValue: null, maxValue: null, positionFilter: null },
    { statKey: "def_sack", pointsPerUnit: 1, flatBonus: 0, minValue: null, maxValue: null, positionFilter: ["DST"] },
  ];
  const entry = (
    id: string,
    teamId: string,
    playerId: string,
    isStarter: boolean,
    week = 5,
  ): LineupEntryRow => ({
    id,
    team_id: teamId,
    week,
    player_id: playerId,
    slot_code: isStarter ? "QB" : "BE",
    is_starter: isStarter,
  });
  const statLine = (playerId: string, statKey: string, value: number): StatLineRow => ({
    player_id: playerId,
    week: 5,
    stat_key: statKey,
    value,
  });
  const matchup = (home: string, away: string, hs: number, as: number): MatchupRow => ({
    id: "m1",
    season_id: "s2026",
    week: 5,
    home_team_id: home,
    away_team_id: away,
    home_score: hs,
    away_score: as,
    is_playoff: false,
    is_championship: false,
    is_final: true,
  });
  const positions = new Map([
    ["p1", "QB"],
    ["p2", "RB"],
    ["p3", "DST"],
  ]);
  const teams = new Map([
    ["t1", "1"],
    ["t2", "2"],
  ]);

  it("computes every row and sums starters against the matchup score", () => {
    const result = computeLineupPoints({
      entries: [
        entry("e1", "t1", "p1", true),
        entry("e2", "t1", "p2", false),
        entry("e3", "t2", "p3", true),
      ],
      statLines: [
        statLine("p1", "pass_yd", 250),
        statLine("p1", "rush_td", 1),
        statLine("p3", "def_sack", 3),
      ],
      rules: miniRules,
      year: 2026,
      positionByPlayer: positions,
      teamEspnId: teams,
      matchups: [matchup("t1", "t2", 16, 3)],
      espnAppliedTotals: new Map([["p1|5", 16]]),
    });

    const byEntry = new Map(result.rows.map((r) => [r.lineup_entry_id, r]));
    expect(byEntry.get("e1")?.points).toBeCloseTo(16, 5);
    expect(byEntry.get("e1")?.espn_applied_total).toBe(16);
    expect(byEntry.get("e2")?.points).toBe(0);
    expect(byEntry.get("e3")?.points).toBe(3);

    expect(result.starterSums).toEqual([
      { week: 5, team_id: "t1", team_espn_id: "1", ours: 16, matchup_score: 16, diff: 0 },
      { week: 5, team_id: "t2", team_espn_id: "2", ours: 3, matchup_score: 3, diff: 0 },
    ]);
    expect(result.zeroStatStarters).toEqual([]);
    expect(result.espnMismatches).toEqual([]);
    expect(result.unknownPositions).toEqual([]);
  });

  it("flags a final-week starter with zero stat lines, but not a bench row", () => {
    const result = computeLineupPoints({
      entries: [entry("e1", "t1", "p1", true), entry("e2", "t1", "p2", false)],
      statLines: [],
      rules: miniRules,
      year: 2026,
      positionByPlayer: positions,
      matchups: [matchup("t1", "t2", 0, 0)],
    });
    expect(result.zeroStatStarters).toHaveLength(1);
    expect(result.zeroStatStarters[0]?.player_id).toBe("p1");
  });

  it("does not flag zero-stat starters in a non-final week", () => {
    const live = matchup("t1", "t2", 0, 0);
    live.is_final = false;
    const result = computeLineupPoints({
      entries: [entry("e1", "t1", "p1", true)],
      statLines: [],
      rules: miniRules,
      year: 2026,
      positionByPlayer: positions,
      matchups: [live],
    });
    expect(result.zeroStatStarters).toEqual([]);
    expect(result.starterSums).toEqual([]);
  });

  it("reports an ESPN appliedTotal mismatch above 0.005", () => {
    const result = computeLineupPoints({
      entries: [entry("e1", "t1", "p1", true)],
      statLines: [statLine("p1", "pass_yd", 250)],
      rules: miniRules,
      year: 2026,
      positionByPlayer: positions,
      matchups: [matchup("t1", "t2", 10, 3)],
      espnAppliedTotals: new Map([["p1|5", 11]]),
    });
    expect(result.espnMismatches).toHaveLength(1);
    expect(result.espnMismatches[0]).toMatchObject({
      player_id: "p1",
      ours: 10,
      espn: 11,
      diff: -1,
    });
  });

  it("lists players whose position is UNKNOWN or missing", () => {
    const result = computeLineupPoints({
      entries: [entry("e1", "t1", "p1", true), entry("e9", "t2", "p9", true)],
      statLines: [],
      rules: miniRules,
      year: 2026,
      positionByPlayer: new Map([["p1", "UNKNOWN"]]),
      matchups: [],
    });
    expect(result.unknownPositions.map((p) => p.player_id).sort()).toEqual([
      "p1",
      "p9",
    ]);
  });
});

/**
 * Write-path tests: a REAL SupabaseClient pointed at a fake origin, with
 * `global.fetch` replaced by canned tables — the same seam dryRunFetch
 * uses, so no casts. The fake implements just enough PostgREST:
 * `col=eq.v` / `col=in.(...)` filters, `order`, the Range header that
 * fetchAllRows pages with, PATCH (update) capture and POST (insert)
 * capture.
 */
interface CapturedRequest {
  method: string;
  table: string;
}
interface CapturedUpdate {
  table: string;
  /** Parsed PATCH body — kept `unknown` so strict equality proves the shape. */
  values: unknown;
  /** The `id=eq.<value>` query param written by `.eq("id", id)`. */
  idFilter: string | null;
}

function fakeSupabase(tables: Record<string, Record<string, unknown>[]>) {
  const requests: CapturedRequest[] = [];
  const updates: CapturedUpdate[] = [];
  const posts: CapturedRequest[] = [];

  const fakeFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const table = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const method = (
      init?.method ??
      (typeof input === "object" && !(input instanceof URL)
        ? input.method
        : "GET")
    ).toUpperCase();
    requests.push({ method, table });

    if (method === "PATCH") {
      updates.push({
        table,
        values: JSON.parse(String(init?.body ?? "null")),
        idFilter: url.searchParams.get("id"),
      });
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      posts.push({ method, table });
      return new Response("[]", {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    let rows = [...(tables[table] ?? [])];
    for (const [column, expr] of url.searchParams) {
      if (column === "select" || column === "order") continue;
      if (expr.startsWith("eq.")) {
        const want = expr.slice(3);
        rows = rows.filter((r) => String(r[column]) === want);
      } else if (expr.startsWith("in.(")) {
        const want = expr.slice(4, -1).split(",");
        rows = rows.filter((r) => want.includes(String(r[column])));
      }
    }
    const orderParam = url.searchParams.get("order");
    if (orderParam != null) {
      const column = orderParam.split(".")[0] ?? "id";
      const direction = orderParam.endsWith(".desc") ? -1 : 1;
      rows.sort(
        (a, b) => String(a[column]).localeCompare(String(b[column])) * direction,
      );
    }
    // postgrest-js sends .range(from, to) as offset/limit query params
    // (older versions used a Range header); honour both so paginated
    // reads see an empty page and stop.
    const offset = url.searchParams.get("offset");
    const limit = url.searchParams.get("limit");
    const range = new Headers(init?.headers).get("Range");
    if (offset != null || limit != null) {
      const from = Number(offset ?? 0);
      rows = rows.slice(from, limit != null ? from + Number(limit) : undefined);
    } else if (range != null) {
      const [from, to] = range.split("-").map(Number);
      rows = rows.slice(from ?? 0, (to ?? from ?? 0) + 1);
    }
    return new Response(JSON.stringify(rows), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const client = createClient<Database>(
    "https://fake.supabase.test",
    "test-service-key",
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: fakeFetch },
    },
  );
  return { client, requests, updates, posts };
}

describe("runLineupPointsFill (write path)", () => {
  const season = { id: "s2026", year: 2026, is_locked: false };
  const matchupRow = {
    id: "m1",
    season_id: "s2026",
    week: 5,
    home_team_id: "t1",
    away_team_id: "t2",
    home_score: 10,
    away_score: 0,
    is_playoff: false,
    is_championship: false,
    is_final: true,
  };
  const tables: Record<string, Record<string, unknown>[]> = {
    teams: [
      { id: "t1", season_id: "s2026", espn_team_id: "1" },
      { id: "t2", season_id: "s2026", espn_team_id: "2" },
    ],
    scoring_rules: [
      {
        season_id: "s2026",
        stat_key: "pass_yd",
        points_per_unit: 0.04,
        flat_bonus: 0,
        min_value: null,
        max_value: null,
        position_filter: null,
      },
    ],
    players: [
      { id: "p1", full_name: "QB One", position: "QB" },
      { id: "p2", full_name: "RB Two", position: "RB" },
    ],
    lineup_entries: [
      { id: "e1", team_id: "t1", week: 5, player_id: "p1", slot_code: "QB", is_starter: true },
      { id: "e2", team_id: "t2", week: 5, player_id: "p2", slot_code: "RB", is_starter: true },
    ],
    stat_lines: [
      { player_id: "p1", year: 2026, week: 5, stat_key: "pass_yd", value: 250 },
    ],
    matchups: [matchupRow],
  };

  it("refuses a locked season before any request", async () => {
    const { client, requests, updates } = fakeSupabase(tables);
    await expect(
      runLineupPointsFill({
        supabase: client,
        season: { ...season, is_locked: true },
        weeks: [5],
        write: true,
      }),
    ).rejects.toThrow(/locked/);
    expect(requests).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("throws on a starter-sum mismatch with zero update calls", async () => {
    const { client, updates } = fakeSupabase({
      ...tables,
      matchups: [{ ...matchupRow, home_score: 12 }],
    });
    await expect(
      runLineupPointsFill({
        supabase: client,
        season,
        weeks: [5],
        write: true,
      }),
    ).rejects.toThrow(/Starter points don't match matchup scores/);
    expect(updates).toHaveLength(0);
  });

  it("scores a final-week zero-stat starter 0 and still writes", async () => {
    const { client, updates } = fakeSupabase(tables);
    const result = await runLineupPointsFill({
      supabase: client,
      season,
      weeks: [5],
      write: true,
    });
    // p2 (RB Two) has no stat lines: reported and scored 0, not a STOP.
    expect(result.zeroStatStarters).toHaveLength(1);
    expect(result.zeroStatStarters[0]?.player_id).toBe("p2");
    expect(result.rowsWritten).toBe(2);
    expect(
      updates.find((u) => u.idFilter === "eq.e2")?.values,
    ).toStrictEqual({ points: 0 });
  });

  it("writes only the points column, one update per entry id", async () => {
    const { client, updates, posts, requests } = fakeSupabase(tables);
    await runLineupPointsFill({
      supabase: client,
      season,
      weeks: [5],
      write: true,
    });
    expect(updates).toHaveLength(2);
    for (const u of updates) {
      expect(u.table).toBe("lineup_entries");
      // toStrictEqual on the body proves no column besides points is sent.
      expect(u.values).toStrictEqual({ points: expect.any(Number) });
    }
    expect(
      updates.find((u) => u.idFilter === "eq.e1")?.values,
    ).toStrictEqual({ points: 10 });
    expect(
      updates.find((u) => u.idFilter === "eq.e2")?.values,
    ).toStrictEqual({ points: 0 });
    // No insert/upsert path anywhere: only reads (GET) and the PATCHes.
    expect(posts).toHaveLength(0);
    expect(
      requests.every((r) => r.method === "GET" || r.method === "PATCH"),
    ).toBe(true);
  });
});
