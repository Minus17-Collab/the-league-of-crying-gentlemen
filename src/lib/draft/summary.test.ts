import { describe, expect, it } from "vitest";
import { letterForPercentile } from "@/lib/grading/draftGrades";
import {
  drafterCareers,
  drafterLabel,
  reportCards,
  stealAndBust,
  undraftedGems,
  type ReportCard,
  type SummaryPick,
} from "./summary";

function pick(overrides: Partial<SummaryPick> = {}): SummaryPick {
  return {
    year: 2025,
    overallPick: 1,
    round: 1,
    franchiseId: "f1",
    managerName: "alpha",
    playerName: "Player One",
    position: "RB",
    seasonPoints: 100,
    voe: 10,
    regradeGrade: "B",
    ...overrides,
  };
}

describe("stealAndBust", () => {
  it("returns the max-voe pick as steal and the min-voe pick as bust", () => {
    const { steal, bust } = stealAndBust([
      pick({ overallPick: 1, voe: 5 }),
      pick({ overallPick: 2, voe: 30, playerName: "Steal" }),
      pick({ overallPick: 3, voe: -20, playerName: "Bust" }),
    ]);
    expect(steal?.playerName).toBe("Steal");
    expect(bust?.playerName).toBe("Bust");
  });

  it("breaks voe ties by earlier overall pick", () => {
    const { steal } = stealAndBust([
      pick({ overallPick: 5, voe: 30, playerName: "Later" }),
      pick({ overallPick: 2, voe: 30, playerName: "Earlier" }),
      pick({ overallPick: 9, voe: -5 }),
    ]);
    expect(steal?.playerName).toBe("Earlier");

    const { bust } = stealAndBust([
      pick({ overallPick: 4, voe: -10, playerName: "LaterLow" }),
      pick({ overallPick: 1, voe: -10, playerName: "EarlyLow" }),
      pick({ overallPick: 9, voe: 50 }),
    ]);
    expect(bust?.playerName).toBe("EarlyLow");
  });

  it("ignores picks with no voe and nulls the bust when one pick is graded", () => {
    const { steal, bust } = stealAndBust([
      pick({ overallPick: 1, voe: null }),
      pick({ overallPick: 2, voe: 7 }),
    ]);
    expect(steal?.voe).toBe(7);
    expect(bust).toBeNull();
  });

  it("returns nulls when no pick is graded", () => {
    const { steal, bust } = stealAndBust([
      pick({ overallPick: 1, voe: null }),
      pick({ overallPick: 2, voe: null }),
    ]);
    expect(steal).toBeNull();
    expect(bust).toBeNull();
  });

  it("nulls the bust when every graded voe is equal", () => {
    const { steal, bust } = stealAndBust([
      pick({ overallPick: 7, voe: 5 }),
      pick({ overallPick: 3, voe: 5 }),
    ]);
    expect(steal?.overallPick).toBe(3);
    expect(bust).toBeNull();
  });
});

describe("drafterLabel", () => {
  function card(franchiseId: string, score: number): ReportCard {
    return { franchiseId, managerName: franchiseId, score, percentile: 0.5, letter: "B", gradedPicks: 1, best: { playerName: null, voe: 0 } };
  }

  it("labels the top and bottom scores and shares ties", () => {
    const cards = [card("a", 0.8), card("b", 0.8), card("c", 0.5), card("d", 0.2), card("e", 0.2)];
    expect(cards.map((c) => drafterLabel(cards, c))).toEqual(["best", "best", null, "worst", "worst"]);
  });

  it("gives no label to a lone card or when every score ties", () => {
    const lone = [card("a", 0.9)];
    expect(drafterLabel(lone, lone[0])).toBeNull();
    const tied = [card("a", 0.5), card("b", 0.5)];
    expect(tied.map((c) => drafterLabel(tied, c))).toEqual([null, null]);
  });
});

describe("reportCards", () => {
  it("scores each manager by the summed voe of their graded picks, ignoring ungraded picks", () => {
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "alpha", voe: -10 }),
      pick({ overallPick: 2, franchiseId: "f1", managerName: "alpha", voe: 15 }),
      pick({ overallPick: 3, franchiseId: "f1", managerName: "alpha", voe: null }),
      pick({ overallPick: 4, franchiseId: "f2", managerName: "bravo", voe: 10 }),
    ]);
    const alpha = cards.find((c) => c.franchiseId === "f1");
    const bravo = cards.find((c) => c.franchiseId === "f2");
    expect(alpha?.score).toBe(5); // -10 + 15; the null-voe pick is not counted
    expect(alpha?.gradedPicks).toBe(2);
    expect(bravo?.score).toBe(10);
  });

  it("counts graded picks with no position and drops managers with no graded picks", () => {
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "alpha", position: null, voe: 9 }),
      pick({ overallPick: 2, franchiseId: "f2", managerName: "bravo", voe: null }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.franchiseId).toBe("f1");
    expect(cards[0]?.score).toBe(9);
    expect(cards[0]?.gradedPicks).toBe(1);
  });

  it("curves the totals by endpoint percentile: best manager A+, worst F", () => {
    // Five managers with distinct totals -> percentiles 1, .75, .5, .25, 0.
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "alpha", voe: 40 }),
      pick({ overallPick: 2, franchiseId: "f2", managerName: "bravo", voe: 20 }),
      pick({ overallPick: 3, franchiseId: "f3", managerName: "charlie", voe: 0 }),
      pick({ overallPick: 4, franchiseId: "f4", managerName: "delta", voe: -20 }),
      pick({ overallPick: 5, franchiseId: "f5", managerName: "echo", voe: -40 }),
    ]);
    expect(cards.map((c) => c.franchiseId)).toEqual(["f1", "f2", "f3", "f4", "f5"]);
    expect(cards.map((c) => c.percentile)).toEqual([1, 0.75, 0.5, 0.25, 0]);
    expect(cards.map((c) => c.letter)).toEqual(["A+", "A-", "B", "C+", "F"]);
  });

  it("gives managers tied on total the same percentile and letter, sorted by name", () => {
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "zulu", voe: 10 }),
      pick({ overallPick: 2, franchiseId: "f2", managerName: "bravo", voe: 10 }),
      pick({ overallPick: 3, franchiseId: "f3", managerName: "charlie", voe: -5 }),
    ]);
    expect(cards.map((c) => c.managerName)).toEqual(["bravo", "zulu", "charlie"]);
    const alpha = cards.find((c) => c.franchiseId === "f1");
    const bravo = cards.find((c) => c.franchiseId === "f2");
    expect(bravo?.percentile).toBe(alpha?.percentile);
    expect(bravo?.letter).toBe(alpha?.letter);
    expect(cards.find((c) => c.franchiseId === "f3")?.letter).not.toBe(alpha?.letter);
  });

  it("treats totals equal to the cent as tied despite float noise", () => {
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "alpha", voe: 0.1 }),
      pick({ overallPick: 2, franchiseId: "f1", managerName: "alpha", voe: 0.2 }),
      pick({ overallPick: 3, franchiseId: "f2", managerName: "bravo", voe: 0.3 }),
      pick({ overallPick: 4, franchiseId: "f3", managerName: "charlie", voe: -5 }),
    ]);
    const a = cards.find((c) => c.franchiseId === "f1");
    const b = cards.find((c) => c.franchiseId === "f2");
    expect(a?.score).toBe(0.3);
    expect(a?.percentile).toBe(b?.percentile);
  });

  it("gives a lone manager percentile 0.5", () => {
    const cards = reportCards([
      pick({ overallPick: 1, franchiseId: "f1", managerName: "alpha", voe: 12 }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.percentile).toBe(0.5);
    expect(cards[0]?.letter).toBe(letterForPercentile(0.5));
  });

  it("marks the manager's max-voe pick as best, ties to the earlier pick", () => {
    const alpha = reportCards([
      pick({ overallPick: 3, franchiseId: "f1", voe: 10, playerName: "Later" }),
      pick({ overallPick: 1, franchiseId: "f1", voe: 10, playerName: "Earlier" }),
      pick({ overallPick: 2, franchiseId: "f1", voe: -5, playerName: "Worst" }),
      pick({ overallPick: 4, franchiseId: "f2", voe: 1 }),
    ]).find((c) => c.franchiseId === "f1");
    expect(alpha?.best.playerName).toBe("Earlier");
    expect(alpha?.best.voe).toBe(10);
    expect(alpha?.gradedPicks).toBe(3);
  });
});

describe("drafterCareers", () => {
  function card(franchiseId: string, percentile: number, score: number): ReportCard {
    return { franchiseId, managerName: franchiseId, score, percentile, letter: letterForPercentile(percentile), gradedPicks: 1, best: { playerName: null, voe: 0 } };
  }

  it("averages each manager's yearly percentiles across their graded seasons", () => {
    const careers = drafterCareers([
      { year: 2024, cards: [card("f1", 1, 40), card("f2", 0, -40)] },
      { year: 2025, cards: [card("f1", 0.5, 0), card("f2", 1, 30), card("f3", 0.25, -10)] },
    ]);
    const byId = new Map(careers.map((c) => [c.franchiseId, c]));
    expect(byId.get("f1")).toMatchObject({ drafts: 2, meanPercentile: 0.75, totalVoe: 40 });
    expect(byId.get("f2")).toMatchObject({ drafts: 2, meanPercentile: 0.5, totalVoe: -10 });
  });

  it("excludes managers with fewer than minDrafts graded seasons", () => {
    const careers = drafterCareers([
      { year: 2024, cards: [card("f1", 1, 40)] },
      { year: 2025, cards: [card("f1", 0.5, 0), card("f3", 0.25, -10)] },
    ]);
    expect(careers.map((c) => c.franchiseId)).toEqual(["f1"]);
    expect(
      drafterCareers([{ year: 2024, cards: [card("f3", 0.25, -10)] }], 1).map((c) => c.franchiseId),
    ).toEqual(["f3"]);
  });

  it("ties equal means despite float noise", () => {
    const careers = drafterCareers([
      { year: 2024, cards: [card("f1", 6 / 9, 0), card("f2", 7 / 9, 0)] },
      { year: 2025, cards: [card("f1", 8 / 9, 0), card("f2", 7 / 9, 0)] },
    ]);
    expect(careers[0]?.meanPercentile).toBe(careers[1]?.meanPercentile);
  });

  it("sums the yearly report-card scores into totalVoe", () => {
    const careers = drafterCareers([
      { year: 2024, cards: [card("f1", 1, 40.25)] },
      { year: 2025, cards: [card("f1", 0.5, -10.15)] },
    ]);
    expect(careers[0]?.totalVoe).toBe(30.1);
    expect(careers[0]?.drafts).toBe(2);
  });

  it("does not count a season that produced no report card for that manager", () => {
    const careers = drafterCareers([
      { year: 2024, cards: [card("f1", 1, 40), card("f2", 0, -40)] },
      { year: 2025, cards: [] }, // season with no graded picks
      { year: 2026, cards: [card("f2", 1, 30), card("f9", 0, -20)] }, // f1 absent
    ]);
    const byId = new Map(careers.map((c) => [c.franchiseId, c]));
    // f1 and f9 each have one graded season: not ranked.
    expect(byId.get("f1")).toBeUndefined();
    expect(byId.get("f9")).toBeUndefined();
    expect(byId.get("f2")).toMatchObject({ drafts: 2, meanPercentile: 0.5, totalVoe: -10 });
  });
});

describe("undraftedGems", () => {
  const players = new Map<string, { name: string; position: string }>([
    ["p-qb", { name: "Quarterback", position: "QB" }],
    ["p-rb", { name: "Runner", position: "RB" }],
    ["p-wr", { name: "Catcher", position: "WR" }],
    ["p-k", { name: "Kicker", position: "K" }],
    ["p-dst", { name: "Defense", position: "DST" }],
    ["p-short", { name: "ShortTimer", position: "RB" }],
  ]);
  const teams = new Map<string, { franchiseId: string; managerName: string }>([
    ["t1", { franchiseId: "f1", managerName: "alpha" }],
    ["t2", { franchiseId: "f2", managerName: "bravo" }],
  ]);
  const entry = (playerId: string, teamId: string, week: number, points: number | null = 10) => ({
    playerId,
    teamId,
    week,
    points,
  });
  const weeksOf = (playerId: string, teamId: string, weeks: number[], points = 10) =>
    weeks.map((w) => entry(playerId, teamId, w, points));

  it("excludes players rostered fewer than 4 weeks", () => {
    const { flex } = undraftedGems(
      [
        ...weeksOf("p-short", "t1", [1, 2, 3], 20),
        ...weeksOf("p-rb", "t1", [1, 2, 3, 4]),
      ],
      new Set<string>(),
      players,
      teams,
    );
    expect(flex.map((r) => r.playerId)).toEqual(["p-rb"]);
  });

  it("counts the best row per week when two teams hold a player in one week", () => {
    const { flex } = undraftedGems(
      [
        entry("p-rb", "t1", 1, 5),
        entry("p-rb", "t2", 1, 15), // same week, other team: max wins
        ...weeksOf("p-rb", "t2", [2, 3, 4]),
      ],
      new Set<string>(),
      players,
      teams,
    );
    expect(flex[0]?.weeks).toBe(4);
    expect(flex[0]?.points).toBe(45); // 15 + 10 + 10 + 10
  });

  it("counts a null-only week as 0 points", () => {
    const { flex } = undraftedGems(
      [entry("p-rb", "t1", 1, null), ...weeksOf("p-rb", "t1", [2, 3, 4])],
      new Set<string>(),
      players,
      teams,
    );
    expect(flex[0]?.points).toBe(30);
  });

  it("excludes drafted players", () => {
    const { qbs, flex } = undraftedGems(
      [
        ...weeksOf("p-qb", "t1", [1, 2, 3, 4]),
        ...weeksOf("p-rb", "t1", [1, 2, 3, 4]),
      ],
      new Set(["p-qb"]),
      players,
      teams,
    );
    expect(qbs).toEqual([]);
    expect(flex.map((r) => r.playerId)).toEqual(["p-rb"]);
  });

  it("puts kickers and defenses in neither list", () => {
    const { qbs, flex } = undraftedGems(
      [
        ...weeksOf("p-k", "t1", [1, 2, 3, 4]),
        ...weeksOf("p-dst", "t1", [1, 2, 3, 4]),
        ...weeksOf("p-wr", "t1", [1, 2, 3, 4], 5),
      ],
      new Set<string>(),
      players,
      teams,
    );
    expect(qbs).toEqual([]);
    expect(flex.map((r) => r.playerId)).toEqual(["p-wr"]);
  });

  it("caps qbs at 3 and flex at 5, ranked by points desc", () => {
    const more = new Map<string, { name: string; position: string }>();
    const entries: { playerId: string; teamId: string; week: number; points: number | null }[] = [];
    for (let i = 0; i < 4; i += 1) {
      more.set(`qb${i}`, { name: `QB Guy ${i}`, position: "QB" });
      entries.push(...weeksOf(`qb${i}`, "t1", [1, 2, 3, 4], 10 + i));
    }
    for (let i = 0; i < 6; i += 1) {
      more.set(`rb${i}`, { name: `RB Guy ${i}`, position: "RB" });
      entries.push(...weeksOf(`rb${i}`, "t1", [1, 2, 3, 4], 10 + i));
    }
    const { qbs, flex } = undraftedGems(entries, new Set<string>(), more, teams);
    expect(qbs.map((r) => r.playerId)).toEqual(["qb3", "qb2", "qb1"]);
    expect(flex.map((r) => r.playerId)).toEqual(["rb5", "rb4", "rb3", "rb2", "rb1"]);
  });

  it("breaks point ties by name asc", () => {
    const tied = new Map<string, { name: string; position: string }>([
      ["p1", { name: "Zed", position: "RB" }],
      ["p2", { name: "Aaron", position: "RB" }],
    ]);
    const { flex } = undraftedGems(
      [
        ...weeksOf("p1", "t1", [1, 2, 3, 4]),
        ...weeksOf("p2", "t1", [1, 2, 3, 4]),
      ],
      new Set<string>(),
      tied,
      teams,
    );
    expect(flex.map((r) => r.name)).toEqual(["Aaron", "Zed"]);
  });

  it("attributes the player to the team holding him in his earliest week", () => {
    const row = undraftedGems(
      [
        entry("p-rb", "t2", 1),
        ...weeksOf("p-rb", "t1", [2, 3, 4]),
      ],
      new Set<string>(),
      players,
      teams,
    ).flex[0];
    expect(row?.pickedUpBy).toBe("bravo");
    expect(row?.pickedUpWeek).toBe(1);
    expect(row?.franchiseId).toBe("f2");
  });

  it("breaks a multi-team earliest week by managerName asc", () => {
    const row = undraftedGems(
      [
        entry("p-rb", "t2", 1), // bravo
        entry("p-rb", "t1", 1), // alpha wins the same-week tie
        ...weeksOf("p-rb", "t2", [2, 3, 4]),
      ],
      new Set<string>(),
      players,
      teams,
    ).flex[0];
    expect(row?.pickedUpBy).toBe("alpha");
    expect(row?.pickedUpWeek).toBe(1);
  });
});
