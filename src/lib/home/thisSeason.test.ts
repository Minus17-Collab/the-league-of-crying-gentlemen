import { describe, expect, it } from "vitest";
import {
  currentWeek,
  gameStatus,
  playoffLineIndex,
  playoffRoundLabel,
  playoffTagsMissing,
  playoffTeamStatus,
  seasonPhase,
  sortStandings,
  weekStatus,
  winPct,
} from "./thisSeason";

const weekRows = (...specs: [number, boolean][]): { week: number; isFinal: boolean }[] =>
  specs.map(([week, isFinal]) => ({ week, isFinal }));

describe("currentWeek", () => {
  it("returns the lowest week that is not all final", () => {
    // 2026-12-14: weeks 1-13 final, week 14 has non-final matchups.
    const games = weekRows(
      [13, true],
      [13, true],
      [14, true],
      [14, false],
      [14, false],
    );
    expect(currentWeek(games)).toBe(14);
  });

  it("does not skip ahead to early-created later weeks", () => {
    // ESPN may create later playoff weeks before earlier ones finish.
    const games = weekRows([13, true], [14, false], [15, false], [16, false]);
    expect(currentWeek(games)).toBe(14);
  });

  it("returns the highest week when every week is final", () => {
    const games = weekRows([15, true], [16, true], [17, true]);
    expect(currentWeek(games)).toBe(17);
  });

  it("returns null for an empty season", () => {
    expect(currentWeek([])).toBeNull();
  });
});

describe("gameStatus", () => {
  it("is final only when is_final is set", () => {
    expect(gameStatus({ homeScore: 120.4, awayScore: 98.2, isFinal: true })).toBe("final");
  });

  it("is in progress when not final and either score is over 0", () => {
    expect(gameStatus({ homeScore: 45.1, awayScore: 0, isFinal: false })).toBe("in_progress");
    expect(gameStatus({ homeScore: 0, awayScore: 12.3, isFinal: false })).toBe("in_progress");
  });

  it("is upcoming when not final and both scores are 0 or null", () => {
    expect(gameStatus({ homeScore: 0, awayScore: 0, isFinal: false })).toBe("upcoming");
    expect(gameStatus({ homeScore: null, awayScore: null, isFinal: false })).toBe("upcoming");
  });
});

describe("weekStatus", () => {
  it("is final only when every row is final", () => {
    expect(
      weekStatus([
        { homeScore: 100, awayScore: 90, isFinal: true },
        { homeScore: 80, awayScore: 70, isFinal: true },
      ]),
    ).toBe("final");
    expect(
      weekStatus([
        { homeScore: 100, awayScore: 90, isFinal: true },
        { homeScore: 0, awayScore: 0, isFinal: false },
      ]),
    ).not.toBe("final");
  });

  it("never reports a non-final 0-0 row as a played game", () => {
    expect(
      weekStatus([{ homeScore: 0, awayScore: 0, isFinal: false }]),
    ).toBe("upcoming");
    expect(
      weekStatus([
        { homeScore: 0, awayScore: 0, isFinal: false },
        { homeScore: 40, awayScore: 0, isFinal: false },
      ]),
    ).toBe("in_progress");
  });
});

describe("seasonPhase", () => {
  it("is off when the season is locked", () => {
    expect(seasonPhase({ isLocked: true, teamCount: 10, matchupCount: 85 })).toBe("off");
  });

  it("is off when the season row has no teams or no matchups yet", () => {
    expect(seasonPhase({ isLocked: false, teamCount: 0, matchupCount: 0 })).toBe("off");
    expect(seasonPhase({ isLocked: false, teamCount: 10, matchupCount: 0 })).toBe("off");
  });

  it("is on for an unlocked season with teams and matchups", () => {
    expect(seasonPhase({ isLocked: false, teamCount: 10, matchupCount: 65 })).toBe("on");
  });
});

describe("playoffRoundLabel", () => {
  it("labels the 8-team, 14-regular-week playoff weeks", () => {
    expect(playoffRoundLabel(15, 14, 8)).toBe("Playoffs, round 1");
    expect(playoffRoundLabel(16, 14, 8)).toBe("Semifinals");
    expect(playoffRoundLabel(17, 14, 8)).toBe("Championship");
  });

  it("returns null for regular-season weeks", () => {
    expect(playoffRoundLabel(14, 14, 8)).toBeNull();
    expect(playoffRoundLabel(1, 14, 8)).toBeNull();
  });
});

describe("sortStandings", () => {
  // League standings as stored on 2026-12-14 (week 14 in progress).
  const standings2026 = [
    { name: "Straight Outta Burrow", wins: 8, losses: 5, ties: 0, pointsFor: 1749.58 },
    { name: "Dashboarded", wins: 3, losses: 9, ties: 1, pointsFor: 1338.28 },
    { name: "Swift Like Taylor", wins: 9, losses: 4, ties: 0, pointsFor: 1742.32 },
    { name: "The Uncle Rico's", wins: 6, losses: 7, ties: 0, pointsFor: 1356.44 },
    { name: "Ik you ceedees nutz", wins: 8, losses: 5, ties: 0, pointsFor: 1504.24 },
    { name: "From The IR With Love", wins: 3, losses: 9, ties: 1, pointsFor: 1351.92 },
    { name: "Kupp My Balls", wins: 7, losses: 6, ties: 0, pointsFor: 1609.7 },
    { name: "Its Allen The Hips", wins: 5, losses: 8, ties: 0, pointsFor: 1414.88 },
    { name: "The McCaffreynators", wins: 7, losses: 6, ties: 0, pointsFor: 1550.52 },
    { name: "Meaty Men", wins: 8, losses: 5, ties: 0, pointsFor: 1458.7 },
  ];

  it("orders by win % (tie = half a win), then points for", () => {
    expect(sortStandings(standings2026).map((t) => t.name)).toEqual([
      "Swift Like Taylor",
      "Straight Outta Burrow",
      "Ik you ceedees nutz",
      "Meaty Men",
      "Kupp My Balls",
      "The McCaffreynators",
      "The Uncle Rico's",
      "Its Allen The Hips",
      "From The IR With Love",
      "Dashboarded",
    ]);
  });

  it("ranks an 8-5 team above another 8-5 team with fewer points", () => {
    const rows = sortStandings(standings2026).filter((t) => t.wins === 8);
    expect(rows.map((t) => t.pointsFor)).toEqual([1749.58, 1504.24, 1458.7]);
  });

  it("ranks a 3-9-1 team above a 3-10 team even with fewer points", () => {
    const rows = [
      { name: "three-ten", wins: 3, losses: 10, ties: 0, pointsFor: 2000 },
      { name: "three-nine-one", wins: 3, losses: 9, ties: 1, pointsFor: 1000 },
    ];
    expect(sortStandings(rows).map((t) => t.name)).toEqual(["three-nine-one", "three-ten"]);
  });

  it("keeps input order on an exact record and points tie", () => {
    const rows = [
      { name: "Zeta", wins: 7, losses: 6, ties: 0, pointsFor: 1500 },
      { name: "Alpha", wins: 7, losses: 6, ties: 0, pointsFor: 1500 },
    ];
    expect(sortStandings(rows).map((t) => t.name)).toEqual(["Zeta", "Alpha"]);
  });
});

describe("winPct", () => {
  it("counts a tie as half a win and returns 0 for no games", () => {
    expect(winPct(3, 9, 1)).toBeCloseTo(3.5 / 13);
    expect(winPct(0, 0, 0)).toBe(0);
  });
});

describe("playoffLineIndex", () => {
  it("is the playoff cutoff while no seeds are set", () => {
    const rows = Array.from({ length: 10 }, () => ({ playoffSeed: null }));
    expect(playoffLineIndex(rows, 8)).toBe(8);
  });

  it("is null once any seed is set", () => {
    const rows = [
      { playoffSeed: null },
      { playoffSeed: 4 },
      { playoffSeed: null },
    ];
    expect(playoffLineIndex(rows, 8)).toBeNull();
  });
});

describe("playoffTeamStatus", () => {
  // 4-team bracket after a 14-week regular season: semis week 15, final week 16.
  const g = (
    week: number,
    home: string,
    away: string,
    homeScore: number,
    awayScore: number,
    isFinal: boolean,
  ) => ({ week, isFinal, homeFranchiseId: home, awayFranchiseId: away, homeScore, awayScore });

  it("keeps both teams of an unfinished 0-0 game alive", () => {
    const games = [g(15, "A", "D", 0, 0, false), g(15, "B", "C", 0, 0, false)];
    const { alive, eliminated } = playoffTeamStatus(games, 15, 14, 4);
    expect([...alive].sort()).toEqual(["A", "B", "C", "D"]);
    expect(eliminated).toEqual([]);
  });

  it("eliminates the losers of an earlier week's final games", () => {
    const games = [
      g(15, "A", "D", 120, 100, true),
      g(15, "B", "C", 90, 110, true),
      g(16, "A", "C", 0, 0, false),
    ];
    const { alive, eliminated } = playoffTeamStatus(games, 16, 14, 4);
    expect([...alive].sort()).toEqual(["A", "C"]);
    expect(eliminated.map((e) => `${e.franchiseId}:${e.round}`).sort()).toEqual([
      "B:Semifinals",
      "D:Semifinals",
    ]);
  });

  it("moves the losing finalist to eliminated once the final is final", () => {
    const games = [
      g(15, "A", "D", 120, 100, true),
      g(15, "B", "C", 90, 110, true),
      g(16, "A", "C", 130.5, 98.2, true),
    ];
    const { alive, eliminated } = playoffTeamStatus(games, 16, 14, 4);
    expect(alive).toEqual(["A"]);
    expect(eliminated[0]).toEqual({ franchiseId: "C", weekOut: 16, round: "Championship" });
  });
});

describe("playoffTagsMissing", () => {
  // H1b (2026-12-15): playoff week games are stored with
  // playoff_bracket = null until the sync tags them, and the home page
  // falls back to the regular-season layout in that case.
  it("is true for a playoff week whose games all have a null bracket", () => {
    const games = [
      { playoffBracket: null },
      { playoffBracket: null },
      { playoffBracket: null },
      { playoffBracket: null },
      { playoffBracket: null },
    ];
    expect(playoffTagsMissing(games, 15, 14)).toBe(true);
  });

  it("ignores is_playoff: untagged rows may still have it set post-sync-fix", () => {
    const games = [
      { playoffBracket: null, isPlayoff: true },
      { playoffBracket: null, isPlayoff: true },
    ];
    expect(playoffTagsMissing(games, 15, 14)).toBe(true);
  });

  it("is false once any game in the week has a bracket tag", () => {
    const games = [{ playoffBracket: "winners" }, { playoffBracket: null }];
    expect(playoffTagsMissing(games, 15, 14)).toBe(false);
  });

  it("is false for a regular-season week even with null brackets", () => {
    const games = [{ playoffBracket: null }, { playoffBracket: null }];
    expect(playoffTagsMissing(games, 14, 14)).toBe(false);
  });

  it("is false when the playoff week has no games", () => {
    expect(playoffTagsMissing([], 15, 14)).toBe(false);
  });
});
