import { describe, expect, it } from "vitest";
import type { TeamWeekResult } from "@/lib/records/types";
import { countAccolades, weeklyExtremes } from "./accolades";

function side(f: string, y: number, w: number, p: number, o: string, op: number, isPlayoff = false): TeamWeekResult {
  return { franchiseId: f, seasonYear: y, week: w, points: p, opponentFranchiseId: o, opponentPoints: op, isPlayoff };
}
function game(y: number, w: number, a: string, ap: number, b: string, bp: number, isPlayoff = false) {
  return [side(a, y, w, ap, b, bp, isPlayoff), side(b, y, w, bp, a, ap, isPlayoff)];
}

describe("weeklyExtremes", () => {
  it("counts top and bottom scorer per week across the whole field, ties shared", () => {
    const games = [
      ...game(2024, 1, "a", 150, "b", 100),
      ...game(2024, 1, "c", 90, "d", 120), // week 1: top a, bottom c
      ...game(2024, 2, "a", 80, "c", 130),
      ...game(2024, 2, "b", 130, "d", 80), // week 2: top b & c tied, bottom a & d tied
      ...game(2024, 15, "d", 200, "a", 10, true), // playoffs ignored
    ];
    const { topDog, cryingTowel } = weeklyExtremes(games);
    expect(Object.fromEntries(topDog)).toEqual({ a: 1, b: 1, c: 1 });
    expect(Object.fromEntries(cryingTowel)).toEqual({ c: 1, a: 1, d: 1 });
  });

  it("keeps seasons apart when week numbers repeat", () => {
    const games = [...game(2024, 1, "a", 100, "b", 90), ...game(2025, 1, "a", 80, "b", 95)];
    const { topDog } = weeklyExtremes(games);
    expect(Object.fromEntries(topDog)).toEqual({ a: 1, b: 1 });
  });
});

describe("countAccolades", () => {
  it("adds season honors and weekly counts per franchise", () => {
    const counts = countAccolades(
      [
        { year: 2024, championId: "a", finalistIds: ["a", "b"], playoffIds: ["a", "b", "b", "c"], lastPlaceIds: ["d"] },
        { year: 2025, championId: null, finalistIds: [], playoffIds: ["a"], lastPlaceIds: ["d"] },
      ],
      { topDog: new Map([["a", 3]]), cryingTowel: new Map([["d", 2]]) },
    );
    expect(counts.get("a")).toMatchObject({ titles: 1, finals: 1, playoffs: 2, topDog: 3, cryingTowel: 0 });
    expect(counts.get("b")).toMatchObject({ titles: 0, finals: 1, playoffs: 1 });
    expect(counts.get("d")).toMatchObject({ toiletBowl: 2, cryingTowel: 2, playoffs: 0 });
  });
});
