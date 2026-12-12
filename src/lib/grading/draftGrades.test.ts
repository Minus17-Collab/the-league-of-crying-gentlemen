import { describe, expect, it } from "vitest";
import {
  computeDraftNightGrade,
  computeRegrade,
  computeRegradeByPool,
  poolAdjacentViolatorsNonIncreasing,
} from "./draftGrades";
import type { GradablePick } from "./types";

function pick(overrides: Partial<GradablePick> = {}): GradablePick {
  return {
    draftPickId: "pick1",
    seasonId: "s2024",
    round: 1,
    overallPick: 1,
    seasonPoints: 100,
    position: "WR",
    adpAtPick: 1,
    ...overrides,
  };
}

describe("poolAdjacentViolatorsNonIncreasing", () => {
  it("leaves an already non-increasing sequence unchanged", () => {
    const entries = [
      { round: 1, value: 100, weight: 5 },
      { round: 2, value: 80, weight: 5 },
      { round: 3, value: 50, weight: 5 },
    ];
    expect(poolAdjacentViolatorsNonIncreasing(entries)).toEqual([100, 80, 50]);
  });

  it("pools an increasing violation into a flat, weighted average", () => {
    const entries = [
      { round: 1, value: 50, weight: 1 },
      { round: 2, value: 70, weight: 1 }, // violates non-increasing
    ];
    // Equal weights -> average of 50 and 70 = 60 for both.
    expect(poolAdjacentViolatorsNonIncreasing(entries)).toEqual([60, 60]);
  });

  it("weights the pooled average by sample count", () => {
    const entries = [
      { round: 1, value: 50, weight: 3 },
      { round: 2, value: 80, weight: 1 }, // violates, but low weight
    ];
    // (50*3 + 80*1) / 4 = 57.5
    expect(poolAdjacentViolatorsNonIncreasing(entries)).toEqual([57.5, 57.5]);
  });

  it("propagates a pooled violation backward if needed", () => {
    const entries = [
      { round: 1, value: 40, weight: 1 },
      { round: 2, value: 40, weight: 1 },
      { round: 3, value: 100, weight: 1 },
    ];
    // Round 3 violates against round 2; pooling (40,40,100) with equal
    // weight collapses to a single flat value of 60 across all three.
    const result = poolAdjacentViolatorsNonIncreasing(entries);
    expect(result[0]).toBeCloseTo(60, 5);
    expect(result[1]).toBeCloseTo(60, 5);
    expect(result[2]).toBeCloseTo(60, 5);
  });

  it("returns an empty array for empty input", () => {
    expect(poolAdjacentViolatorsNonIncreasing([])).toEqual([]);
  });

  it("handles a single entry", () => {
    expect(poolAdjacentViolatorsNonIncreasing([{ round: 1, value: 42, weight: 1 }])).toEqual([42]);
  });
});

describe("computeRegrade", () => {
  it("grades a pick against its own position slot, not the whole draft class", () => {
    // Curve seasons make QB1 (~153 adjusted) far more valuable than
    // RB1 (~80 adjusted). In season "t" a QB and an RB taken in the
    // same round with identical seasonPoints must land on opposite
    // sides of their own expectation.
    const picks = [
      pick({ draftPickId: "c1qb", seasonId: "c1", overallPick: 1, position: "QB", seasonPoints: 200 }),
      pick({ draftPickId: "c1rb", seasonId: "c1", overallPick: 2, position: "RB", seasonPoints: 50 }),
      pick({ draftPickId: "c2qb", seasonId: "c2", overallPick: 1, position: "QB", seasonPoints: 100 }),
      pick({ draftPickId: "c2rb", seasonId: "c2", overallPick: 2, position: "RB", seasonPoints: 50 }),
      pick({ draftPickId: "qb", seasonId: "t", round: 2, overallPick: 10, position: "QB", seasonPoints: 150 }),
      pick({ draftPickId: "rb", seasonId: "t", round: 2, overallPick: 11, position: "RB", seasonPoints: 150 }),
    ];
    const results = computeRegrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    const qb = byId.get("qb");
    const rb = byId.get("rb");
    expect(qb?.voe).toBeLessThan(0);
    expect(rb?.voe).toBeGreaterThan(0);
    expect(qb?.voe).not.toBe(rb?.voe);
  });

  it("gives voe 0 to a QB1 scoring exactly the expected QB1 value", () => {
    // Each season's only graded pick: scale(s) = seasonPoints/pooledMean,
    // so every adj equals pooledMean = 150 and expected(QB,1) = 150.
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", position: "QB", seasonPoints: 100 }),
      pick({ draftPickId: "b", seasonId: "s2", position: "QB", seasonPoints: 200 }),
      pick({ draftPickId: "c", seasonId: "s3", position: "QB", seasonPoints: 150 }),
    ];
    const results = computeRegrade(picks);
    for (const r of results) {
      expect(r.expectedPoints).not.toBeNull();
      expect(r.voe).toBeCloseTo(0, 10);
    }
  });

  it("is season-scale invariant: doubling one season's points changes no grade", () => {
    const base = [
      pick({ draftPickId: "a1", seasonId: "A", overallPick: 1, position: "QB", seasonPoints: 120 }),
      pick({ draftPickId: "a2", seasonId: "A", overallPick: 2, position: "RB", seasonPoints: 80 }),
      pick({ draftPickId: "a3", seasonId: "A", overallPick: 3, position: "WR", seasonPoints: 60 }),
      pick({ draftPickId: "b1", seasonId: "B", overallPick: 1, position: "QB", seasonPoints: 100 }),
      pick({ draftPickId: "b2", seasonId: "B", overallPick: 2, position: "RB", seasonPoints: 100 }),
      pick({ draftPickId: "b3", seasonId: "B", overallPick: 3, position: "WR", seasonPoints: 40 }),
    ];
    const before = computeRegrade(base);
    const doubled = base.map((p) =>
      p.seasonId === "A" && p.seasonPoints != null
        ? { ...p, seasonPoints: p.seasonPoints * 2 }
        : p,
    );
    const after = computeRegrade(doubled);
    expect(after.map((r) => r.regradeGrade)).toEqual(before.map((r) => r.regradeGrade));
    // Sanity: the scale actually moved — A's voe doubled, B's did not.
    const beforeA1 = before.find((r) => r.draftPickId === "a1")?.voe ?? 0;
    const afterA1 = after.find((r) => r.draftPickId === "a1")?.voe ?? 0;
    const beforeB1 = before.find((r) => r.draftPickId === "b1")?.voe ?? 0;
    const afterB1 = after.find((r) => r.draftPickId === "b1")?.voe ?? 0;
    expect(afterA1).toBeCloseTo(beforeA1 * 2, 10);
    expect(afterB1).toBeCloseTo(beforeB1, 10);
  });

  it("bands the top and bottom of a season-position's voe distribution (30 graded picks)", () => {
    // regradeGrade is an endpoint-inclusive percentile within the
    // pick's own season AND position: with distinct voes the lowest
    // is 0 -> "F" and the highest 1 -> "A+" at any n >= 2.
    // Curve season: 30 QBs at 100 points each. Target season: 30 QBs
    // with strictly decreasing points -> strictly decreasing voe.
    const curveSeason = Array.from({ length: 30 }, (_, i) =>
      pick({
        draftPickId: `c${i}`,
        seasonId: "curve",
        overallPick: i + 1,
        position: "QB",
        seasonPoints: 100,
      }),
    );
    const targetSeason = Array.from({ length: 30 }, (_, i) =>
      pick({
        draftPickId: `t${i}`,
        seasonId: "t",
        overallPick: i + 1,
        position: "QB",
        seasonPoints: 200 - i,
      }),
    );
    const results = computeRegrade([...curveSeason, ...targetSeason]);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    expect(byId.get("t0")?.regradeGrade).toBe("A+");
    expect(byId.get("t15")?.regradeGrade).toBe("B"); // 14/29 ≈ 0.483
    expect(byId.get("t29")?.regradeGrade).toBe("F");
  });

  it("curves each position separately: 10 kickers get A+ and F just like 20 QBs", () => {
    // Curve season: 10 Ks at 50 and 20 QBs at 150 (flat points, so the
    // curve contributes the same value to every slot). Target season:
    // 10 Ks with points 60-i and 20 QBs with points 200-j — each
    // position's voe is strictly decreasing in draft order, so the
    // endpoint percentiles are fixed regardless of the season scale.
    const curve = [
      ...Array.from({ length: 10 }, (_, i) =>
        pick({
          draftPickId: `ck${i}`,
          seasonId: "c",
          overallPick: i + 1,
          position: "K",
          seasonPoints: 50,
        }),
      ),
      ...Array.from({ length: 20 }, (_, j) =>
        pick({
          draftPickId: `cq${j}`,
          seasonId: "c",
          overallPick: j + 11,
          position: "QB",
          seasonPoints: 150,
        }),
      ),
    ];
    const target = (qb5Points: number): GradablePick[] => [
      ...Array.from({ length: 10 }, (_, i) =>
        pick({
          draftPickId: `tk${i}`,
          seasonId: "t",
          overallPick: i + 1,
          position: "K",
          seasonPoints: 60 - i,
        }),
      ),
      ...Array.from({ length: 20 }, (_, j) =>
        pick({
          draftPickId: `tq${j}`,
          seasonId: "t",
          overallPick: j + 11,
          position: "QB",
          seasonPoints: j === 5 ? qb5Points : 200 - j,
        }),
      ),
    ];
    const byId = (picks: GradablePick[]) =>
      new Map(computeRegrade(picks).map((r) => [r.draftPickId, r]));
    const before = byId([...curve, ...target(195)]);
    expect(before.get("tk0")?.regradeGrade).toBe("A+");
    expect(before.get("tk9")?.regradeGrade).toBe("F");
    expect(before.get("tq0")?.regradeGrade).toBe("A+");
    expect(before.get("tq19")?.regradeGrade).toBe("F");
    // Changing a QB's points moves the season scale and every kicker's
    // voe, but no kicker's within-position ordering — so no letter moves.
    const after = byId([...curve, ...target(120)]);
    for (let i = 0; i < 10; i += 1) {
      expect(after.get(`tk${i}`)?.regradeGrade).toBe(before.get(`tk${i}`)?.regradeGrade);
    }
    // Sanity: the perturbation did reach the kickers' voe.
    expect(after.get("tk0")?.voe).not.toBeCloseTo(before.get("tk0")?.voe ?? 0, 8);
  });

  it("gives tied voes the same grade (average rank)", () => {
    // Every season's mean is 70 -> all scales are 1, so
    // voe = points - slot expectation. t's K2 and K3 both land 7.5
    // below their slot's expected value -> tied voe -> shared grade.
    // c's K2/K3 tie at +7.5 for the same reason.
    const picks = [
      pick({ draftPickId: "ck1", seasonId: "c", overallPick: 1, position: "K", seasonPoints: 120 }),
      pick({ draftPickId: "ck2", seasonId: "c", overallPick: 2, position: "K", seasonPoints: 60 }),
      pick({ draftPickId: "ck3", seasonId: "c", overallPick: 3, position: "K", seasonPoints: 30 }),
      pick({ draftPickId: "tk1", seasonId: "t", overallPick: 1, position: "K", seasonPoints: 150 }),
      pick({ draftPickId: "tk2", seasonId: "t", overallPick: 2, position: "K", seasonPoints: 45 }),
      pick({ draftPickId: "tk3", seasonId: "t", overallPick: 3, position: "K", seasonPoints: 15 }),
    ];
    const byId = new Map(computeRegrade(picks).map((r) => [r.draftPickId, r]));
    expect(byId.get("tk2")?.voe).toBeCloseTo(-7.5, 10);
    expect(byId.get("tk3")?.voe).toBeCloseTo(-7.5, 10);
    // Sorted [-7.5, -7.5, 15]: tied pair -> (0 + 1/2)/2 = 0.25 -> C+.
    expect(byId.get("tk2")?.regradeGrade).toBe("C+");
    expect(byId.get("tk3")?.regradeGrade).toBe("C+");
    expect(byId.get("tk1")?.regradeGrade).toBe("A+");
    // Sorted [-15, 7.5, 7.5]: tied pair -> (1 + 1/2)/2 = 0.75 -> A-.
    expect(byId.get("ck2")?.regradeGrade).toBe("A-");
    expect(byId.get("ck3")?.regradeGrade).toBe("A-");
  });

  it("smooths the per-position curve non-increasing and uses slot L for sparse slots beyond it", () => {
    // Three seasons each draft 3 QBs (n = 3 per slot 1..3); only c1
    // drafts a 4th QB (n = 1 at slot 4, beyond L = 3). Raw slot means
    // violate (slot 2 > slot 1) so PAVA must pool them flat; the
    // n = 1 slot-4 pick must inherit the smoothed value at L, not its
    // own 300-point mean.
    const qbs = (seasonId: string, includeQ4: boolean): GradablePick[] => [
      pick({ draftPickId: `${seasonId}q1`, seasonId, overallPick: 1, position: "QB", seasonPoints: 90 }),
      pick({ draftPickId: `${seasonId}q2`, seasonId, overallPick: 2, position: "QB", seasonPoints: 120 }),
      pick({ draftPickId: `${seasonId}q3`, seasonId, overallPick: 3, position: "QB", seasonPoints: 60 }),
      ...(includeQ4
        ? [pick({ draftPickId: `${seasonId}q4`, seasonId, overallPick: 4, position: "QB", seasonPoints: 300 })]
        : []),
    ];
    const picks = [...qbs("c1", true), ...qbs("c2", false), ...qbs("c3", false)];
    const results = computeRegrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    const ep = (id: string): number => {
      const r = byId.get(id);
      if (r?.expectedPoints == null) throw new Error(`${id} missing expectedPoints`);
      return r.expectedPoints;
    };
    // Pooled flat across the violation: slot 1 == slot 2 > slot 3.
    expect(ep("c1q1")).toBeCloseTo(ep("c1q2"), 10);
    expect(ep("c1q1")).toBeGreaterThan(ep("c1q3"));
    // Slot 4 (n = 1, beyond L = 3) uses the smoothed value at L.
    expect(ep("c1q4")).toBeCloseTo(ep("c1q3"), 10);
    expect(byId.get("c1q4")?.voe ?? 0).toBeGreaterThan(200);
  });

  it("ignores a null-seasonPoints pick in the curves and grades but still reports its expected points", () => {
    const base = [
      pick({ draftPickId: "a", seasonId: "s1", overallPick: 1, position: "WR", seasonPoints: 120 }),
      pick({ draftPickId: "b", seasonId: "s2", overallPick: 1, position: "WR", seasonPoints: 80 }),
    ];
    const nullPick = pick({
      draftPickId: "k",
      seasonId: "s1",
      overallPick: 9,
      position: "K",
      seasonPoints: null,
    });
    const withNull = computeRegrade([...base, nullPick]);
    expect(withNull.filter((r) => r.draftPickId !== "k")).toEqual(computeRegrade(base));
    const k = withNull.find((r) => r.draftPickId === "k");
    expect(k?.voe).toBeNull();
    expect(k?.regradeGrade).toBeNull();
    expect(k?.regradeRank).toBeNull();
    // Position known but no K has graded picks anywhere -> no curve.
    expect(k?.expectedPoints).toBeNull();
  });

  it("still reports expectedPoints for an ungraded pick whose position has a curve", () => {
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", position: "WR", overallPick: 5, seasonPoints: 80 }),
      pick({ draftPickId: "b", seasonId: "s2", position: "WR", overallPick: 5, seasonPoints: null }),
    ];
    const results = computeRegrade(picks);
    const b = results.find((r) => r.draftPickId === "b");
    // b is WR1 in s2; expected(WR,1) = 80 and s2's scale defaults to 1.
    expect(b?.expectedPoints).toBe(80);
    expect(b?.voe).toBeNull();
  });

  it("gives a seasonPoints-0 pick the full negative VOE for its slot", () => {
    // D1b (owner decision 2026-12-12): a drafted player never on a
    // league roster is graded on real season points — 0 is a real
    // score, so voe = 0 - expected, not null.
    const picks = [
      pick({ draftPickId: "c1", seasonId: "c1", overallPick: 1, position: "QB", seasonPoints: 150 }),
      pick({ draftPickId: "c2", seasonId: "c2", overallPick: 1, position: "QB", seasonPoints: 150 }),
      pick({ draftPickId: "t", seasonId: "t", overallPick: 1, position: "QB", seasonPoints: 0 }),
    ];
    const t = computeRegrade(picks).find((r) => r.draftPickId === "t");
    expect(t?.expectedPoints).not.toBeNull();
    expect(t?.expectedPoints ?? 0).toBeGreaterThan(0);
    expect(t?.voe).toBeCloseTo(-(t?.expectedPoints ?? 0), 10);
    // Graded, not skipped: a 0-scoring pick is a full bust for its slot.
    expect(t?.regradeGrade).not.toBeNull();
    expect(t?.regradeRank).not.toBeNull();
  });

  it("counts a null-points pick toward its position slot (next QB is still QB2)", () => {
    // Curve seasons at scale 1: expected(QB,1) = 150, expected(QB,2)
    // pools the two 50s with t's own QB2 -> 200/3. t's first QB has no
    // recorded points but still occupies slot 1.
    const picks = [
      pick({ draftPickId: "c1q1", seasonId: "c1", overallPick: 1, position: "QB", seasonPoints: 150 }),
      pick({ draftPickId: "c1q2", seasonId: "c1", overallPick: 2, position: "QB", seasonPoints: 50 }),
      pick({ draftPickId: "c2q1", seasonId: "c2", overallPick: 1, position: "QB", seasonPoints: 150 }),
      pick({ draftPickId: "c2q2", seasonId: "c2", overallPick: 2, position: "QB", seasonPoints: 50 }),
      pick({ draftPickId: "tq1", seasonId: "t", overallPick: 1, position: "QB", seasonPoints: null }),
      pick({ draftPickId: "tq2", seasonId: "t", overallPick: 3, position: "QB", seasonPoints: 100 }),
    ];
    const results = computeRegrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    // tq2 is graded as QB2 (expected 200/3), not QB1 (expected 150).
    expect(byId.get("tq2")?.expectedPoints).toBeCloseTo(200 / 3, 8);
    expect(byId.get("tq2")?.voe).toBeCloseTo(100 / 3, 8);
    // The null QB1 still gets its slot-1 expectation (position known).
    expect(byId.get("tq1")?.expectedPoints).toBeCloseTo(150, 8);
    expect(byId.get("tq1")?.voe).toBeNull();
  });

  it("fills a zero-sample slot at or below L with the nearest lower slot's smoothed value", () => {
    // Both seasons draft 3 QBs; the QB2 has null seasonPoints in every
    // season, so slot 2 has zero graded samples while slots 1 (200) and
    // 3 (100) have n = 2 each (L = 3). Slot 2 inherits slot 1's
    // smoothed value of 200, not slot 3's.
    const qbs = (seasonId: string): GradablePick[] => [
      pick({ draftPickId: `${seasonId}q1`, seasonId, overallPick: 1, position: "QB", seasonPoints: 200 }),
      pick({ draftPickId: `${seasonId}q2`, seasonId, overallPick: 2, position: "QB", seasonPoints: null }),
      pick({ draftPickId: `${seasonId}q3`, seasonId, overallPick: 3, position: "QB", seasonPoints: 100 }),
    ];
    const results = computeRegrade([...qbs("c1"), ...qbs("c2")]);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    // Each season's mean over graded picks is 150 = pooled mean -> scale 1.
    expect(byId.get("c1q1")?.expectedPoints).toBeCloseTo(200, 10);
    expect(byId.get("c1q2")?.expectedPoints).toBeCloseTo(200, 10);
    expect(byId.get("c2q2")?.expectedPoints).toBeCloseTo(
      byId.get("c2q1")?.expectedPoints ?? 0,
      10,
    );
    expect(byId.get("c1q2")?.voe).toBeNull();
  });

  it("uses scale 1 for a season whose graded picks average 0, keeping voe finite", () => {
    // z's two graded picks average 0 (60 and -60), so its scale must
    // fall back to 1 like the pooled-mean-0 default — otherwise
    // adj = points / 0 makes every voe in the season NaN.
    const picks = [
      pick({ draftPickId: "c1qb", seasonId: "c1", overallPick: 1, position: "QB", seasonPoints: 100 }),
      pick({ draftPickId: "c2qb", seasonId: "c2", overallPick: 1, position: "QB", seasonPoints: 100 }),
      pick({ draftPickId: "zqb", seasonId: "z", overallPick: 1, position: "QB", seasonPoints: 60 }),
      pick({ draftPickId: "zrb", seasonId: "z", overallPick: 2, position: "RB", seasonPoints: -60 }),
    ];
    const results = computeRegrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    const zqb = byId.get("zqb");
    const zrb = byId.get("zrb");
    expect(Number.isFinite(zqb?.voe)).toBe(true);
    expect(Number.isFinite(zrb?.voe)).toBe(true);
    // Scale 1: expected(QB,1) = pooled adj mean (100/2 + 100/2 + 60)/3
    // = 160/3 read back at scale 1; voe = 60 - 160/3 = 20/3.
    expect(zqb?.expectedPoints).toBeCloseTo(160 / 3, 10);
    expect(zqb?.voe).toBeCloseTo(20 / 3, 10);
  });

  it("returns null for every output when position is unknown", () => {
    const picks = [pick({ draftPickId: "a", position: null })];
    const [result] = computeRegrade(picks);
    expect(result.expectedPoints).toBeNull();
    expect(result.voe).toBeNull();
    expect(result.regradeGrade).toBeNull();
    expect(result.regradeRank).toBeNull();
  });

  it("ranks picks within a season by VOE, independent of other seasons", () => {
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", overallPick: 1, position: "WR", seasonPoints: 300 }),
      pick({ draftPickId: "b", seasonId: "s1", overallPick: 2, position: "WR", seasonPoints: 100 }),
      pick({ draftPickId: "c", seasonId: "s2", overallPick: 1, position: "WR", seasonPoints: 300 }),
    ];
    const results = computeRegrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    expect(byId.get("a")?.regradeRank).toBe(1);
    expect(byId.get("b")?.regradeRank).toBe(2);
    expect(byId.get("c")?.regradeRank).toBe(1);
  });

  it("is deterministic across repeated calls", () => {
    const picks = [
      pick({ draftPickId: "a", overallPick: 1, seasonPoints: 120 }),
      pick({ draftPickId: "b", overallPick: 2, seasonPoints: 90 }),
    ];
    expect(computeRegrade(picks)).toEqual(computeRegrade(picks));
  });
});

describe("computeRegradeByPool", () => {
  // D1b part 2: seasons flagged `exclude_from_alltime` (2023 — different
  // scoring, "not counted against anything") never feed the expected
  // curve of counted seasons and are each graded against themselves.
  const countedPicks = (): GradablePick[] => [
    pick({ draftPickId: "y24q1", seasonId: "y2024", overallPick: 1, position: "QB", seasonPoints: 180 }),
    pick({ draftPickId: "y24q2", seasonId: "y2024", overallPick: 5, position: "QB", seasonPoints: 90 }),
    pick({ draftPickId: "y24rb", seasonId: "y2024", overallPick: 2, position: "RB", seasonPoints: 140 }),
    pick({ draftPickId: "y25q1", seasonId: "y2025", overallPick: 1, position: "QB", seasonPoints: 160 }),
    pick({ draftPickId: "y25q2", seasonId: "y2025", overallPick: 4, position: "QB", seasonPoints: 100 }),
    pick({ draftPickId: "y25rb", seasonId: "y2025", overallPick: 3, position: "RB", seasonPoints: 120 }),
  ];
  const archivePicks = (multiplier = 1, seasonId = "a2023"): GradablePick[] => [
    pick({ draftPickId: `${seasonId}q1`, seasonId, overallPick: 1, position: "QB", seasonPoints: 300 * multiplier }),
    pick({ draftPickId: `${seasonId}q2`, seasonId, overallPick: 2, position: "QB", seasonPoints: 150 * multiplier }),
    pick({ draftPickId: `${seasonId}rb`, seasonId, overallPick: 3, position: "RB", seasonPoints: 240 * multiplier }),
  ];

  it("equals computeRegrade(all) when no season is archived", () => {
    const picks = [...countedPicks(), ...archivePicks()];
    expect(computeRegradeByPool(picks, new Set())).toEqual(computeRegrade(picks));
  });

  it("keeps every counted season's result identical when archive picks are added or changed", () => {
    // 2023's different scoring would pull the pooled curve anywhere if
    // it leaked in; counted (2024/2025) picks' expectedPoints, voe,
    // grade and rank must not move.
    const counted = countedPicks();
    const baselineById = new Map(
      computeRegradeByPool(counted, new Set()).map((r) => [r.draftPickId, r]),
    );
    for (const arch of [archivePicks(), archivePicks(10), archivePicks(0.01)]) {
      const pooledById = new Map(
        computeRegradeByPool([...counted, ...arch], new Set(["a2023"])).map((r) => [
          r.draftPickId,
          r,
        ]),
      );
      for (const [id, result] of baselineById) {
        expect(pooledById.get(id), id).toEqual(result);
      }
    }
  });

  it("grades each archive season alone, against its own picks only", () => {
    const archA = archivePicks();
    const archB = archivePicks(3, "a2020");
    const counted = countedPicks();
    const pooled = computeRegradeByPool(
      [...counted, ...archA, ...archB],
      new Set(["a2023", "a2020"]),
    );
    const pooledById = new Map(pooled.map((r) => [r.draftPickId, r]));
    for (const seasonPicks of [archA, archB]) {
      for (const r of computeRegrade(seasonPicks)) {
        expect(pooledById.get(r.draftPickId), r.draftPickId).toEqual(r);
      }
    }
    // Sanity: grading the archive season pooled with counted seasons
    // would give a different expectedPoints — the isolation matters.
    const mixedById = new Map(
      computeRegrade([...counted, ...archA]).map((r) => [r.draftPickId, r]),
    );
    expect(pooledById.get("a2023q1")?.expectedPoints).not.toBeCloseTo(
      mixedById.get("a2023q1")?.expectedPoints ?? 0,
      8,
    );
  });
});

describe("computeDraftNightGrade", () => {
  it("ranks reach values within a season by mid-rank percentile and bands them", () => {
    // sorted reach values: [-40, 0, 40] -> percentiles 0.1667, 0.5, 0.8333
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", overallPick: 50, adpAtPick: 10 }), // reach +40 (steal)
      pick({ draftPickId: "b", seasonId: "s1", overallPick: 10, adpAtPick: 50 }), // reach -40 (big reach)
      pick({ draftPickId: "c", seasonId: "s1", overallPick: 20, adpAtPick: 20 }), // reach 0
    ];
    const results = computeDraftNightGrade(picks);
    const byId = new Map(results.map((r) => [r.draftPickId, r]));
    expect(byId.get("a")?.reachValue).toBe(40);
    expect(byId.get("b")?.reachValue).toBe(-40);
    expect(byId.get("a")?.draftNightGrade).toBe("A-");
    expect(byId.get("b")?.draftNightGrade).toBe("C");
    expect(byId.get("c")?.draftNightGrade).toBe("B");
  });

  it("returns null reachValue and grade when ADP could not be matched", () => {
    const picks = [pick({ draftPickId: "a", adpAtPick: null })];
    const [result] = computeDraftNightGrade(picks);
    expect(result.reachValue).toBeNull();
    expect(result.draftNightGrade).toBeNull();
  });

  it("curves within one season independent of another season's picks", () => {
    // In season s1, pick "a" is the best of 2 (top percentile); in
    // season s2, an identical reach value is the only pick in its pool
    // (mid percentile by default) — grading must not mix the pools.
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", overallPick: 50, adpAtPick: 10 }),
      pick({ draftPickId: "b", seasonId: "s1", overallPick: 10, adpAtPick: 50 }),
      pick({ draftPickId: "c", seasonId: "s2", overallPick: 50, adpAtPick: 10 }),
    ];
    const results = computeDraftNightGrade(picks);
    const a = results.find((r) => r.draftPickId === "a");
    const c = results.find((r) => r.draftPickId === "c");
    expect(a?.draftNightGrade).toBe("A-");
    expect(c?.draftNightGrade).toBe("B");
  });

  it("does not let unmatched-ADP picks affect other picks' percentile in the same season", () => {
    const picks = [
      pick({ draftPickId: "a", seasonId: "s1", overallPick: 50, adpAtPick: 10 }),
      pick({ draftPickId: "b", seasonId: "s1", adpAtPick: null }),
    ];
    const results = computeDraftNightGrade(picks);
    const a = results.find((r) => r.draftPickId === "a");
    // Only pick in the season's valid pool -> alone -> mid-percentile grade.
    expect(a?.reachValue).toBe(40);
    expect(a?.draftNightGrade).toBe("B");
  });
});
