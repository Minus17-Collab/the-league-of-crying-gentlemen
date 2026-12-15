import { describe, expect, it } from "vitest";
import {
  benchPoints,
  lowestScore,
  orderMatchups,
  recordAfterWeek,
  topStarter,
  weekNav,
  type RecapLineupEntry,
  type RecapSeasonGame,
} from "./summary";

function game(over: Partial<RecapSeasonGame>): RecapSeasonGame {
  return {
    week: 1,
    isFinal: true,
    isPlayoff: false,
    homeFranchiseId: "AAA",
    awayFranchiseId: "BBB",
    homeScore: 100,
    awayScore: 90,
    ...over,
  };
}

function entry(over: Partial<RecapLineupEntry>): RecapLineupEntry {
  return {
    teamId: "T1",
    playerId: "p1",
    playerName: "Player One",
    position: "RB",
    isStarter: true,
    slotCode: "RB",
    points: 10,
    ...over,
  };
}

describe("recordAfterWeek", () => {
  const games = [
    game({ week: 1, homeScore: 100, awayScore: 90 }),
    game({ week: 2, homeFranchiseId: "AAA", awayFranchiseId: "CCC", homeScore: 80, awayScore: 80 }),
    // A still-live week reports 0-0 -- not a real tie, never counted.
    game({ week: 2, isFinal: false, homeFranchiseId: "BBB", awayFranchiseId: "CCC", homeScore: 0, awayScore: 0 }),
    game({ week: 3, homeScore: 70, awayScore: 95 }),
    game({ week: 15, isPlayoff: true, homeScore: 120, awayScore: 110 }),
  ];

  it("counts only final regular-season games with week <= N", () => {
    expect(recordAfterWeek(games, "AAA", 1)).toEqual({ wins: 1, losses: 0, ties: 0 });
    expect(recordAfterWeek(games, "AAA", 2)).toEqual({ wins: 1, losses: 0, ties: 1 });
    expect(recordAfterWeek(games, "AAA", 3)).toEqual({ wins: 1, losses: 1, ties: 1 });
  });

  it("ignores non-final games and playoff games", () => {
    // BBB's week-2 non-final game adds nothing; AAA's week-15 playoff
    // win is not part of the regular-season record.
    expect(recordAfterWeek(games, "BBB", 2)).toEqual({ wins: 0, losses: 1, ties: 0 });
    expect(recordAfterWeek(games, "AAA", 15)).toEqual({ wins: 1, losses: 1, ties: 1 });
  });

  it("returns zeros for a franchise with no games", () => {
    expect(recordAfterWeek(games, "ZZZ", 5)).toEqual({ wins: 0, losses: 0, ties: 0 });
  });
});

describe("topStarter", () => {
  it("returns the highest-scoring starter", () => {
    const entries = [
      entry({ playerId: "a", playerName: "Andy Average", points: 20 }),
      entry({ playerId: "b", playerName: "Bench Hero", isStarter: false, slotCode: "BE", points: 45 }),
      entry({ playerId: "c", playerName: "Top Dog", points: 30 }),
    ];
    expect(topStarter(entries)?.playerName).toBe("Top Dog");
  });

  it("ignores bench rows even when they outscore every starter", () => {
    const entries = [
      entry({ playerName: "Quiet Starter", points: 5 }),
      entry({ playerName: "Bench Monster", isStarter: false, slotCode: "BE", points: 50 }),
    ];
    expect(topStarter(entries)?.playerName).toBe("Quiet Starter");
  });

  it("skips null points and returns null when nothing scored", () => {
    expect(topStarter([entry({ points: null })])).toBeNull();
    expect(topStarter([])).toBeNull();
  });

  it("breaks point ties by player name", () => {
    const entries = [
      entry({ playerId: "z", playerName: "Zed Last", points: 25 }),
      entry({ playerId: "a", playerName: "Aaron First", points: 25 }),
    ];
    expect(topStarter(entries)?.playerName).toBe("Aaron First");
  });
});

describe("benchPoints", () => {
  it("sums non-starter points excluding IR, nulls counting as 0", () => {
    const entries = [
      entry({ playerName: "Bench A", isStarter: false, slotCode: "BE", points: 10 }),
      entry({ playerName: "Bench B", isStarter: false, slotCode: "BE", points: 14 }),
      entry({ playerName: "Bench Null", isStarter: false, slotCode: "BE", points: null }),
      entry({ playerName: "Injured Reserve", isStarter: false, slotCode: "IR", points: 20 }),
      entry({ playerName: "Starter", isStarter: true, points: 99 }),
    ];
    const result = benchPoints(entries);
    expect(result.points).toBe(24);
    expect(result.best?.playerName).toBe("Bench B");
  });

  it("returns no best player when every bench row is null", () => {
    const result = benchPoints([
      entry({ isStarter: false, slotCode: "BE", points: null }),
    ]);
    expect(result.points).toBe(0);
    expect(result.best).toBeNull();
  });

  it("returns zero for an all-starter lineup", () => {
    const result = benchPoints([entry({ points: 30 }), entry({ playerId: "p2", points: 20 })]);
    expect(result.points).toBe(0);
    expect(result.best).toBeNull();
  });
});

describe("lowestScore", () => {
  it("returns the lowest side score among final games", () => {
    const games = [
      game({ homeFranchiseId: "AAA", awayFranchiseId: "BBB", homeScore: 88.2, awayScore: 120.5 }),
      game({ homeFranchiseId: "CCC", awayFranchiseId: "DDD", homeScore: 95, awayScore: 101 }),
    ];
    expect(lowestScore(games)).toEqual({ franchiseId: "AAA", score: 88.2 });
  });

  it("ignores non-final rows: a live 0-0 is never the lowest", () => {
    const games = [
      game({ isFinal: false, homeFranchiseId: "CCC", awayFranchiseId: "DDD", homeScore: 0, awayScore: 0 }),
      game({ homeScore: 95, awayScore: 101 }),
    ];
    expect(lowestScore(games)?.score).toBe(95);
  });

  it("returns null when no game is final", () => {
    expect(lowestScore([game({ isFinal: false, homeScore: 0, awayScore: 0 })])).toBeNull();
    expect(lowestScore([])).toBeNull();
  });
});

describe("orderMatchups", () => {
  const row = (playoffBracket: string | null, label: string) => ({ playoffBracket, label });
  const labels = (rows: { label: string }[]) => rows.map((r) => r.label);

  it("puts winners-bracket games first in playoff weeks, stable within groups", () => {
    const rows = [
      row("losers_consolation", "c1"),
      row("winners", "w1"),
      row("winners_consolation", "wc"),
      row("winners", "w2"),
    ];
    expect(labels(orderMatchups(rows))).toEqual(["w1", "w2", "c1", "wc"]);
  });

  it("keeps input order in a regular week", () => {
    const rows = [row(null, "a"), row(null, "b"), row(null, "c")];
    expect(labels(orderMatchups(rows))).toEqual(["a", "b", "c"]);
  });
});

describe("weekNav", () => {
  it("links the neighboring weeks that exist", () => {
    expect(weekNav([1, 2, 3, 5], 1)).toEqual({ prev: null, next: 2 });
    expect(weekNav([1, 2, 3, 5], 3)).toEqual({ prev: 2, next: 5 });
    expect(weekNav([1, 2, 3, 5], 5)).toEqual({ prev: 3, next: null });
  });

  it("handles a single-week season", () => {
    expect(weekNav([7], 7)).toEqual({ prev: null, next: null });
  });
});
