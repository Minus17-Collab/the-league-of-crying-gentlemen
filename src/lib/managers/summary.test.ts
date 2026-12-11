import { describe, expect, it } from "vitest";
import { careerTotals, isWinnersBracketWin, ordinal, pickFavorites } from "./summary";

describe("isWinnersBracketWin", () => {
  const us = new Set(["t1"]);
  const game = (over: Partial<Parameters<typeof isWinnersBracketWin>[0]>) => ({
    home_team_id: "t1",
    away_team_id: "t2",
    home_score: 120,
    away_score: 100,
    playoff_bracket: "winners",
    ...over,
  });

  it("counts a winners-bracket win at home or away", () => {
    expect(isWinnersBracketWin(game({}), us)).toBe(true);
    expect(
      isWinnersBracketWin(game({ home_team_id: "t2", away_team_id: "t1", home_score: 90 }), us),
    ).toBe(true);
  });
  it("does not count a winners-bracket loss or tie", () => {
    expect(isWinnersBracketWin(game({ home_score: 80 }), us)).toBe(false);
    expect(isWinnersBracketWin(game({ home_score: 100 }), us)).toBe(false);
  });
  it("does not count consolation-bracket wins", () => {
    expect(isWinnersBracketWin(game({ playoff_bracket: "losers_consolation" }), us)).toBe(false);
    expect(isWinnersBracketWin(game({ playoff_bracket: "winners_consolation" }), us)).toBe(false);
    expect(isWinnersBracketWin(game({ playoff_bracket: null }), us)).toBe(false);
  });
  it("ignores unscored games and games we were not in", () => {
    expect(isWinnersBracketWin(game({ away_score: null }), us)).toBe(false);
    expect(isWinnersBracketWin(game({ home_team_id: "t3" }), us)).toBe(false);
  });
});

describe("pickFavorites", () => {
  const names: Record<string, string> = { a: "Josh Allen", b: "De'Von Achane", c: "Zay Flowers" };
  const nameOf = (id: string) => names[id] ?? "";

  it("returns the single most-started player", () => {
    expect(pickFavorites(new Map([["a", 5], ["b", 3]]), nameOf)).toEqual(["a"]);
  });
  it("returns every player tied at the top, sorted by name", () => {
    expect(pickFavorites(new Map([["a", 5], ["c", 1], ["b", 5]]), nameOf)).toEqual(["b", "a"]);
  });
  it("returns nothing when there are no starts", () => {
    expect(pickFavorites(new Map(), nameOf)).toEqual([]);
  });
});

describe("careerTotals", () => {
  it("sums the record and counts titles and best finish", () => {
    expect(
      careerTotals([
        { wins: 9, losses: 5, ties: 0, final_rank: 1 },
        { wins: 6, losses: 7, ties: 1, final_rank: 4 },
        { wins: 3, losses: 11, ties: null, final_rank: null },
      ]),
    ).toEqual({ wins: 18, losses: 23, ties: 1, titles: 1, bestFinish: 1 });
  });
  it("gives a null best finish when no season has a final rank", () => {
    expect(careerTotals([{ wins: 2, losses: 1, ties: 0, final_rank: null }])).toEqual({
      wins: 2,
      losses: 1,
      ties: 0,
      titles: 0,
      bestFinish: null,
    });
  });
});

describe("ordinal", () => {
  it("formats finishing places", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd",
    ]);
  });
});
