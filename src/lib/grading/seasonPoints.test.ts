import { describe, expect, it } from "vitest";
import { parseNoRosterPoints, resolveSeasonPoints } from "./seasonPoints";

// D1b (owner decision 2026-12-12): drafted players with no
// lineup_entries rows in their draft season are graded on their real
// season points from data/history/no-roster-points.json — 0 is a real
// score. The file is a fallback only; lineup rows always win.

describe("resolveSeasonPoints", () => {
  it("uses the lineup total when the player has lineup rows, even with a file fallback present", () => {
    const result = resolveSeasonPoints({
      lineupTotal: 110.0,
      hasLineupRows: true,
      fallback: 55,
    });
    expect(result).toEqual({ points: 110.0, source: "lineup" });
  });

  it("never uses the file when lineup rows exist — an all-null-points season stays null, source lineup", () => {
    // hasLineupRows with every row's points null is today's behaviour:
    // season_points is null, and the fallback must not kick in.
    const result = resolveSeasonPoints({
      lineupTotal: undefined,
      hasLineupRows: true,
      fallback: 77.3,
    });
    expect(result).toEqual({ points: null, source: "lineup" });
  });

  it("uses the file only when the player has no lineup rows at all", () => {
    const result = resolveSeasonPoints({
      lineupTotal: undefined,
      hasLineupRows: false,
      fallback: 42.4,
    });
    expect(result).toEqual({ points: 42.4, source: "no-roster-file" });
  });

  it("returns 0, not null, for a file entry of 0 — never played is a real score", () => {
    const result = resolveSeasonPoints({
      lineupTotal: undefined,
      hasLineupRows: false,
      fallback: 0,
    });
    expect(result).toEqual({ points: 0, source: "no-roster-file" });
  });

  it("returns null/missing when there are no lineup rows and no file entry", () => {
    const result = resolveSeasonPoints({
      lineupTotal: undefined,
      hasLineupRows: false,
      fallback: undefined,
    });
    expect(result).toEqual({ points: null, source: "missing" });
  });
});

describe("parseNoRosterPoints", () => {
  it("parses a small fixture into year -> playerId -> points maps", () => {
    const parsed = parseNoRosterPoints({
      source: "test fixture",
      seasons: {
        "2024": {
          "player-a": { name: "Alpha", points: 110.0 },
          "player-b": { name: "Beta", points: 0 },
        },
        "2025": {
          "player-c": { name: "Gamma", points: 77.3 },
        },
      },
    });
    expect(parsed).toEqual(
      new Map([
        [
          2024,
          new Map([
            ["player-a", 110.0],
            ["player-b", 0],
          ]),
        ],
        [2025, new Map([["player-c", 77.3]])],
      ]),
    );
  });

  it("parses the checked-in data/history/no-roster-points.json fixture", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    // vitest runs from the repo root; import.meta.url is not a file URL here.
    const json = JSON.parse(
      readFileSync(join(process.cwd(), "data/history/no-roster-points.json"), "utf-8"),
    );
    const parsed = parseNoRosterPoints(json);
    expect(parsed.get(2024)?.get("4d8c44a0-1da3-4c79-b1b1-ebef81496c7d")).toBe(110.0);
    expect(parsed.get(2025)?.get("1c7660a7-2fbf-46fa-9959-f5016952bd9a")).toBe(0);
    expect(parsed.get(2025)?.size).toBe(7);
  });

  it("rejects a negative points value", () => {
    expect(() =>
      parseNoRosterPoints({
        source: "bad",
        seasons: { "2024": { "player-a": { name: "Alpha", points: -1 } } },
      }),
    ).toThrow();
  });

  it("rejects a non-finite points value", () => {
    expect(() =>
      parseNoRosterPoints({
        source: "bad",
        seasons: {
          "2024": { "player-a": { name: "Alpha", points: Number.POSITIVE_INFINITY } },
        },
      }),
    ).toThrow();
  });

  it("rejects a payload with no \"seasons\" key", () => {
    expect(() => parseNoRosterPoints({ source: "bad" })).toThrow();
  });
});
