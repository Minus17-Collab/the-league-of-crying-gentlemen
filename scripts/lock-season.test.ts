// @vitest-environment node
//
// Plan P4a: lock-season write-path tests against a REAL SupabaseClient
// pointed at a fake origin — the same seam dryRunFetch and the P3
// write-path tests (scripts/lib/lineup-points.test.ts) use. Proves the
// preview/--check/--confirm paths write exactly what they promise:
// preview writes nothing, --check PATCHes only lock_pending_at, and
// --confirm PATCHes only is_locked then runs the post-lock graders.
//
// champWeek for the fixture season: 14 regular weeks + ceil(log2(4)) = 16,
// so the coverage gate needs a matchup row in every week 1..16.

import { describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types.ts";
import {
  runLockCheck,
  runLockConfirm,
  runLockPreview,
} from "./lock-season.ts";

interface CapturedRequest {
  method: string;
  table: string;
}
interface CapturedUpdate {
  table: string;
  values: unknown;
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
      updates.push({ table, values: JSON.parse(String(init?.body ?? "null")) });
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

const SEASON = {
  id: "s2026",
  year: 2026,
  is_locked: false,
  lock_pending_at: null,
  regular_weeks: 14,
  playoff_teams: 4,
  playoff_matchup_period_length: 1,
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
  it("sets only is_locked then runs the post-lock graders", async () => {
    const { client, updates, posts } = fakeSupabase(fixtureTables());
    const runPostLock = vi.fn();
    const { locked } = await runLockConfirm({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-12T12:00:00Z"), // a Tuesday — pending skips due gate
      runPostLock,
    });
    expect(locked).toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe("seasons");
    expect(updates[0].values).toStrictEqual({ is_locked: true });
    expect(posts).toHaveLength(0);
    expect(runPostLock).toHaveBeenCalledWith(2026);
  });

  it("refuses an already-locked season before any request", async () => {
    const { client, requests, updates } = fakeSupabase(fixtureTables());
    await expect(
      runLockConfirm({
        supabase: client,
        season: { ...SEASON, is_locked: true },
        now: DUE_NOW,
        runPostLock: vi.fn(),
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
    const { locked } = await runLockConfirm({
      supabase: client,
      season: { ...SEASON, lock_pending_at: "2027-01-06T12:00:00.000Z" },
      now: new Date("2027-01-12T12:00:00Z"),
      runPostLock,
    });
    expect(locked).toBe(false);
    expect(updates).toHaveLength(0);
    expect(posts).toHaveLength(0);
    expect(runPostLock).not.toHaveBeenCalled();
  });
});
