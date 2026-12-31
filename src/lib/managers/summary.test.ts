import { describe, expect, it } from "vitest";
import {
  careerTotals,
  formatOrdinal,
  isWinnersBracketWin,
  pickFavorites,
  type BracketMatchup,
} from "./summary";

const OUR_TEAMS = new Set(["t1", "t2"]);

function matchup(overrides: Partial<BracketMatchup> = {}): BracketMatchup {
  return {
    home_team_id: "t1",
    away_team_id: "t9",
    home_score: 120,
    away_score: 100,
    playoff_bracket: "winners",
    ...overrides,
  };
}

describe("isWinnersBracketWin", () => {
  it("is true for a winners-bracket win, home or away", () => {
    expect(isWinnersBracketWin(matchup(), OUR_TEAMS)).toBe(true);
    expect(
      isWinnersBracketWin(
        matchup({ home_team_id: "t9", away_team_id: "t2", home_score: 90, away_score: 110 }),
        OUR_TEAMS,
      ),
    ).toBe(true);
  });

  it("is false for a winners-bracket loss", () => {
    expect(isWinnersBracketWin(matchup({ home_score: 80 }), OUR_TEAMS)).toBe(false);
  });

  it("is false for consolation-bracket wins", () => {
    expect(
      isWinnersBracketWin(matchup({ playoff_bracket: "losers_consolation" }), OUR_TEAMS),
    ).toBe(false);
    expect(
      isWinnersBracketWin(matchup({ playoff_bracket: "winners_consolation" }), OUR_TEAMS),
    ).toBe(false);
    expect(isWinnersBracketWin(matchup({ playoff_bracket: null }), OUR_TEAMS)).toBe(false);
  });

  it("is false when a score is missing or the game tied", () => {
    expect(isWinnersBracketWin(matchup({ home_score: null }), OUR_TEAMS)).toBe(false);
    expect(isWinnersBracketWin(matchup({ away_score: null }), OUR_TEAMS)).toBe(false);
    expect(isWinnersBracketWin(matchup({ away_score: 120 }), OUR_TEAMS)).toBe(false);
  });

  it("is false when neither side is ours", () => {
    expect(
      isWinnersBracketWin(matchup({ home_team_id: "t8", away_team_id: "t9" }), OUR_TEAMS),
    ).toBe(false);
  });
});

describe("pickFavorites", () => {
  const NAMES: Record<string, string> = {
    a: "Josh Allen",
    b: "De'Von Achane",
    c: "Ja'Marr Chase",
    x: "Bob",
    y: "Alice",
  };
  const nameOf = (id: string) => NAMES[id] ?? id;

  it("returns the sole top starter", () => {
    expect(
      pickFavorites(
        new Map([
          ["a", 5],
          ["b", 3],
        ]),
        nameOf,
      ),
    ).toEqual(["a"]);
  });

  it("returns every player tied at the top start count", () => {
    // Tied players are sorted by display name, not by id: "De'Von Achane"
    // (b) comes before "Josh Allen" (a).
    expect(
      pickFavorites(
        new Map([
          ["a", 5],
          ["b", 5],
          ["c", 1],
        ]),
        nameOf,
      ),
    ).toEqual(["b", "a"]);
  });

  it("sorts tied players by name, not by id", () => {
    expect(
      pickFavorites(
        new Map([
          ["x", 4],
          ["y", 4],
        ]),
        nameOf,
      ),
    ).toEqual(["y", "x"]);
  });

  it("returns [] when nobody has a start", () => {
    expect(pickFavorites(new Map(), nameOf)).toEqual([]);
  });
});

describe("careerTotals", () => {
  it("sums wins, losses and ties across seasons", () => {
    const t = careerTotals([
      { wins: 5, losses: 3, ties: 0, final_rank: 2 },
      { wins: 4, losses: 3, ties: 1, final_rank: 1 },
    ]);
    expect(t.record).toEqual({ wins: 9, losses: 6, ties: 1 });
  });

  it("counts titles (final_rank 1) and the best finish", () => {
    const t = careerTotals([
      { wins: 8, losses: 0, ties: 0, final_rank: 1 },
      { wins: 2, losses: 6, ties: 0, final_rank: 7 },
      { wins: 6, losses: 2, ties: 0, final_rank: 1 },
    ]);
    expect(t.titles).toBe(2);
    expect(t.bestFinish).toBe(1);
  });

  it("ignores a season with a null final_rank", () => {
    const t = careerTotals([
      { wins: 3, losses: 5, ties: 0, final_rank: null },
      { wins: 4, losses: 4, ties: 0, final_rank: 6 },
    ]);
    expect(t.titles).toBe(0);
    expect(t.bestFinish).toBe(6);
  });

  it("gives a null best finish when no season has a final rank", () => {
    expect(
      careerTotals([{ wins: 1, losses: 2, ties: 0, final_rank: null }]).bestFinish,
    ).toBeNull();
    expect(careerTotals([])).toEqual({
      record: { wins: 0, losses: 0, ties: 0 },
      titles: 0,
      bestFinish: null,
    });
  });

  it("treats null wins/losses/ties as 0", () => {
    const t = careerTotals([{ wins: null, losses: null, ties: null, final_rank: 3 }]);
    expect(t.record).toEqual({ wins: 0, losses: 0, ties: 0 });
  });
});

describe("formatOrdinal", () => {
  it("formats finishing positions as ordinals", () => {
    expect(formatOrdinal(1)).toBe("1st");
    expect(formatOrdinal(2)).toBe("2nd");
    expect(formatOrdinal(3)).toBe("3rd");
    expect(formatOrdinal(4)).toBe("4th");
    expect(formatOrdinal(7)).toBe("7th");
    expect(formatOrdinal(11)).toBe("11th");
    expect(formatOrdinal(12)).toBe("12th");
    expect(formatOrdinal(13)).toBe("13th");
    expect(formatOrdinal(21)).toBe("21st");
    expect(formatOrdinal(22)).toBe("22nd");
    expect(formatOrdinal(23)).toBe("23rd");
  });

  it("renders an em dash when there is no finish", () => {
    expect(formatOrdinal(null)).toBe("—");
  });
});
