// @vitest-environment node
//
// Plan P4a: lock-season write-path tests against a REAL SupabaseClient
// pointed at a fake origin — the same seam dryRunFetch and the P3
// write-path tests (scripts/lib/lineup-points.test.ts) use. Proves the
// preview/--check/--confirm paths write exactly what they promise:
// preview writes nothing, --check PATCHes only lock_pending_at, and
// --confirm PATCHes only is_locked then runs the post-lock graders.
//
// Plan P4c: --confirm then creates the year+1 season. runCreateNextSeason
// is covered directly below: create, already-exists (zero POSTs), and
// rollback (DELETE of the new season row) when a child insert fails.
//
// champWeek for the fixture season: 14 regular weeks + ceil(log2(4)) = 16,
// so the coverage gate needs a matchup row in every week 1..16.

import { describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types.ts";
import {
  runCreateNextOnly,
  runCreateNextSeason,
  runLockCheck,
  runLockConfirm,
  runLockPreview,
} from "./lock-season.ts";

type SeasonRow = Database["public"]["Tables"]["seasons"]["Row"];

interface CapturedRequest {
  method: string;
  table: string;
}
interface CapturedUpdate {
  table: string;
  values: unknown;
}
interface CapturedPost {
  method: string;
  table: string;
  values: unknown;
}
interface CapturedDelete {
  table: string;
  params: Record<string, string>;
}

function fakeSupabase(
  tables: Record<string, Record<string, unknown>[]>,
  opts: { failPosts?: string[] } = {},
) {
  const requests: CapturedRequest[] = [];
  const updates: CapturedUpdate[] = [];
  const posts: CapturedPost[] = [];
  const deletes: CapturedDelete[] = [];
  const failPosts = new Set(opts.failPosts ?? []);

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
      updates.push({ table, values: JSON.parse(String(init?.body ?? "null")) });
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      posts.push({
        method,
        table,
        values: JSON.parse(String(init?.body ?? "null")),
      });
      if (failPosts.has(table)) {
        return new Response(
          JSON.stringify({
            message: `insert into ${table} failed`,
            code: "P0001",
            details: null,
            hint: null,
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("[]", {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (method === "DELETE") {
      deletes.push({
        table,
        params: Object.fromEntries(url.searchParams),
      });
      return new Response(null, { status: 204 });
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
  return { client, requests, updates, posts, deletes };
}

const SEASON: SeasonRow = {
  id: "s2026",
  year: 2026,
  is_locked: false,
  lock_pending_at: null,
  regular_weeks: 14,
  playoff_teams: 4,
  playoff_matchup_period_length: 1,
  league_id: "l1",
  espn_league_id: "771894515",
  draft_type: "SNAKE",
  keeper_count: 0,
  divisions: null,
  exclude_from_alltime: false,
  created_at: "2026-01-01T00:00:00.000Z",
};

/** The Wednesday after a Tuesday ESPN finalization (see can-lock.test). */
const DUE_NOW = new Date("2027-01-06T12:00:00Z"); // a Wednesday
const NOT_DUE_NOW = new Date("2027-01-05T12:00:00Z"); // the Tuesday

function fixtureTables(
  overrides: Record<string, Record<string, unknown>[]> = {},
) {
  const matchups: Record<string, unknown>[] = [];
  const lineup_entries: Record<string, unknown>[] = [];
  // champWeek is 16 for the fixture season, so the week-coverage gate
  // needs a matchup row in every week 1..16 and starter sums matching
  // each score.
  for (let week = 1; week <= 16; week++) {
    const isChamp = week === 16;
    matchups.push({
      week,
      season_id: "s2026",
      home_team_id: "t1",
      away_team_id: "t2",
      home_score: isChamp ? 110 : 100,
      away_score: isChamp ? 95 : 90,
      is_final: true,
      is_championship: isChamp,
    });
    lineup_entries.push(
      { team_id: "t1", week, is_starter: true, points: isChamp ? 110 : 100 },
      { team_id: "t2", week, is_starter: true, points: isChamp ? 95 : 90 },
    );
  }
  return {
    seasons: [{ ...SEASON }],
    teams: [
      { id: "t1", season_id: "s2026" },
      { id: "t2", season_id: "s2026" },
    ],
    matchups,
    lineup_entries,
    ...overrides,
  };
}

const NEXT_SEASON_CHILDREN = {
  roster_slots: [
    {
      id: "rs1",
      season_id: "s2026",
      slot_code: "QB",
      eligible_positions: ["QB"],
      count: 1,
      is_starting_slot: true,
      sort_order: 0,
    },
    {
      id: "rs2",
      season_id: "s2026",
      slot_code: "BE",
      eligible_positions: ["QB", "RB", "WR", "TE", "K", "DST"],
      count: 6,
      is_starting_slot: false,
      sort_order: 8,
    },
  ],
  scoring_rules: [
    {
      id: "sr1",
      season_id: "s2026",
      stat_key: "pass_yd",
      points_per_unit: 0.04,
      flat_bonus: 0,
      min_value: null,
      max_value: null,
      position_filter: null,
      sort_order: 0,
    },
  ],
};

describe("runLockPreview (preview, no flag)", () => {
  it("runs the gates and writes nothing", async () => {
    const { client, requests, updates, posts } = fakeSupabase(fixtureTables());
    const { evaluation } = await runLockPreview({
      supabase: client,
      season: SEASON,
      now: DUE_NOW,
    });
    expect(evaluation.champWeek).toBe(16);
    expect(evaluation.verdict).toEqual({ ok: true, reasons: [] });
    // Prove no mutation request of any kind was issued.
    expect(updates).toHaveLength(0);
    expect(posts).toHaveLength(0);
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });
});

describe("runLockCheck (--check)", () => {
  it("sets only lock_pending_at when due and all gates pass", async () => {
    const { client, updates, posts, requests } = fakeSupabase(fixtureTables());
    const { pendingSet } = await runLockCheck({
      supabase: client,
      season: SEASON,
      now: DUE_NOW,
    });
    expect(pendingSet).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe("seasons");
    expect(updates[0].values).toStrictEqual({
      lock_pending_at: DUE_NOW.toISOString(),
    });
    expect(posts).toHaveLength(0);
    expect(
      requests.every((r) => r.method === "GET" || r.method === "PATCH"),
    ).toBe(true);
  });

  it("writes nothing when the season isn't due yet", async () => {
    const { client, updates, posts } = fakeSupabase(fixtureTables());
    const { pendingSet } = await runLockCheck({
      supabase: client,
      season: SEASON,
      now: NOT_DUE_NOW,
    });
    expect(pendingSet).toBe(false);
    expect(updates).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it("writes nothing when a gate fails", async () => {
    const { client, updates, posts } = fakeSupabase(
      fixtureTables({
        matchups: [
          {
            week: 16,
            season_id: "s2026",
            home_team_id: "t1",
            away_team_id: "t2",
            home_score: 110,
            away_score: 95,
            is_final: false, // championship not final yet
            is_championship: true,
          },
        ],
      }),
    );
    const { pendingSet } = await runLockCheck({
      supabase: client,
      season: SEASON,
      now: DUE_NOW,
    });
    expect(pendingSet).toBe(false);
    expect(updates).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it("doesn't re-flag an already-pending season", async () => {
    const { client, updates } = fakeSupabase(
      fixtureTables({
        seasons: [
          { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
        ],
      }),
    );
    const { pendingSet } = await runLockCheck({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-07T12:00:00Z"),
    });
    expect(pendingSet).toBe(false);
    expect(updates).toHaveLength(0);
  });
});

describe("runLockConfirm (--confirm)", () => {
  it("sets only is_locked, runs the graders, then creates the next season", async () => {
    const { client, updates, posts } = fakeSupabase(fixtureTables());
    const order: string[] = [];
    const runPostLock = vi.fn(() => {
      order.push("postLock");
    });
    const createNextSeason = vi.fn(async () => {
      order.push("createNext");
    });
    const { locked } = await runLockConfirm({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-12T12:00:00Z"), // a Tuesday — pending skips due gate
      runPostLock,
      createNextSeason,
    });
    expect(locked).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe("seasons");
    expect(updates[0].values).toStrictEqual({ is_locked: true });
    expect(posts).toHaveLength(0); // injected stub — no real insert
    expect(runPostLock).toHaveBeenCalledWith(2026);
    expect(createNextSeason).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2026 }),
    );
    expect(order).toEqual(["postLock", "createNext"]);
  });

  it("creates real year+1 rows when createNextSeason isn't injected", async () => {
    const { client, posts } = fakeSupabase(
      fixtureTables({ ...NEXT_SEASON_CHILDREN }),
    );
    const { locked } = await runLockConfirm({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-12T12:00:00Z"),
      runPostLock: vi.fn(),
    });
    expect(locked).toBe(true);
    expect(posts.map((p) => p.table)).toEqual([
      "seasons",
      "roster_slots",
      "scoring_rules",
    ]);
    expect(posts[0].values).toMatchObject({
      year: 2027,
      is_locked: false,
      league_id: "l1",
    });
  });

  it("refuses an already-locked season before any request", async () => {
    const { client, requests, updates } = fakeSupabase(fixtureTables());
    await expect(
      runLockConfirm({
        supabase: client,
        season: { ...SEASON, is_locked: true },
        now: DUE_NOW,
        runPostLock: vi.fn(),
        createNextSeason: vi.fn(),
      }),
    ).rejects.toThrow(/already locked/);
    expect(requests).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("writes nothing and doesn't run graders when gates fail", async () => {
    const { client, updates, posts } = fakeSupabase(
      fixtureTables({
        lineup_entries: [
          { team_id: "t1", week: 15, is_starter: true, points: null },
        ],
      }),
    );
    const runPostLock = vi.fn();
    const createNextSeason = vi.fn(async () => undefined);
    const { locked } = await runLockConfirm({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-12T12:00:00Z"),
      runPostLock,
      createNextSeason,
    });
    expect(locked).toBe(false);
    expect(updates).toHaveLength(0);
    expect(posts).toHaveLength(0);
    expect(runPostLock).not.toHaveBeenCalled();
    expect(createNextSeason).not.toHaveBeenCalled();
  });
});

describe("runCreateNextSeason", () => {
  it("inserts year+1 with copied settings, then its slots and rules", async () => {
    const { client, posts, updates, deletes } = fakeSupabase({
      seasons: [{ ...SEASON, is_locked: true }],
      ...NEXT_SEASON_CHILDREN,
    });
    const { created, nextYear } = await runCreateNextSeason({
      supabase: client,
      season: { ...SEASON, is_locked: true },
    });
    expect(created).toBe(true);
    expect(nextYear).toBe(2027);
    expect(updates).toHaveLength(0);
    expect(deletes).toHaveLength(0);
    expect(posts.map((p) => p.table)).toEqual([
      "seasons",
      "roster_slots",
      "scoring_rules",
    ]);

    const seasonPost = posts[0].values;
    expect(seasonPost).toMatchObject({
      year: 2027,
      league_id: "l1",
      espn_league_id: "771894515",
      regular_weeks: 14,
      playoff_teams: 4,
      playoff_matchup_period_length: 1,
      draft_type: "SNAKE",
      keeper_count: 0,
      is_locked: false,
      lock_pending_at: null,
      exclude_from_alltime: false,
    });
    const newSeasonId = (seasonPost as { id: string }).id;
    expect(newSeasonId).toBeTruthy();
    expect(newSeasonId).not.toBe("s2026");

    const slots = posts[1].values as Record<string, unknown>[];
    expect(slots).toHaveLength(2);
    for (const row of slots) {
      expect(row.season_id).toBe(newSeasonId);
      expect("id" in row).toBe(false);
    }
    expect(slots[0]).toMatchObject({
      slot_code: "QB",
      eligible_positions: ["QB"],
      count: 1,
    });

    const rules = posts[2].values as Record<string, unknown>[];
    expect(rules).toHaveLength(1);
    expect(rules[0].season_id).toBe(newSeasonId);
    expect(rules[0]).toMatchObject({
      stat_key: "pass_yd",
      points_per_unit: 0.04,
    });
  });

  it("does nothing — zero POSTs — when the next season already exists", async () => {
    const { client, posts, deletes, requests } = fakeSupabase({
      seasons: [
        { ...SEASON, is_locked: true },
        { ...SEASON, id: "s2027", year: 2027 },
      ],
      ...NEXT_SEASON_CHILDREN,
    });
    const { created } = await runCreateNextSeason({
      supabase: client,
      season: { ...SEASON, is_locked: true },
    });
    expect(created).toBe(false);
    expect(posts).toHaveLength(0);
    expect(deletes).toHaveLength(0);
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("deletes the new season row when a child insert fails", async () => {
    const { client, posts, deletes } = fakeSupabase(
      {
        seasons: [{ ...SEASON, is_locked: true }],
        ...NEXT_SEASON_CHILDREN,
      },
      { failPosts: ["scoring_rules"] },
    );
    await expect(
      runCreateNextSeason({
        supabase: client,
        season: { ...SEASON, is_locked: true },
      }),
    ).rejects.toThrow(/scoring_rules/);
    expect(posts.map((p) => p.table)).toEqual([
      "seasons",
      "roster_slots",
      "scoring_rules",
    ]);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].table).toBe("seasons");
    // The rollback must target the row just inserted — never the source.
    const newSeasonId = (posts[0].values as { id: string }).id;
    expect(deletes[0].params.id).toBe(`eq.${newSeasonId}`);
  });
});

describe("runCreateNextOnly (--create-next-only)", () => {
  it("refuses an unlocked season before any request", async () => {
    const { client, requests } = fakeSupabase({
      seasons: [{ ...SEASON }],
      ...NEXT_SEASON_CHILDREN,
    });
    await expect(
      runCreateNextOnly({ supabase: client, season: SEASON }),
    ).rejects.toThrow(/not locked/);
    expect(requests).toHaveLength(0);
  });

  it("runs the create step for a locked season", async () => {
    const { client, posts } = fakeSupabase({
      seasons: [{ ...SEASON, is_locked: true }],
      ...NEXT_SEASON_CHILDREN,
    });
    const { created, nextYear } = await runCreateNextOnly({
      supabase: client,
      season: { ...SEASON, is_locked: true },
    });
    expect(created).toBe(true);
    expect(nextYear).toBe(2027);
    expect(posts[0].table).toBe("seasons");
  });
});
