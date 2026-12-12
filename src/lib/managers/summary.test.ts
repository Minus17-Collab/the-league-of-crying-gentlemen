import { describe, expect, it } from "vitest";
import {
  careerTotals,
  isWinnersBracketWin,
  ordinal,
  pickFavorites,
  rivalryHighlights,
} from "./summary";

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

describe("rivalryHighlights", () => {
  const r = (name: string, wins: number, losses: number, ties = 0) => ({
    opponentFranchiseId: `id-${name}`,
    opponentName: name,
    wins,
    losses,
    ties,
    games: wins + losses + ties,
  });

  it("returns null owns and nemesis for an empty list", () => {
    expect(rivalryHighlights([])).toEqual({ owns: null, nemesis: null });
  });

  it("returns nulls when nobody reaches minGames", () => {
    expect(rivalryHighlights([r("alpha", 2, 0), r("beta", 0, 2)])).toEqual({
      owns: null,
      nemesis: null,
    });
  });

  it("ignores an unbeaten opponent below minGames", () => {
    // "padded" is 2-0 but only 2 games; "steady" 1-2 (.333) beats "winless" 0-3 (0)
    const out = rivalryHighlights([r("padded", 2, 0), r("steady", 1, 2), r("winless", 0, 3)]);
    expect(out.owns?.opponentName).toBe("steady");
    expect(out.nemesis?.opponentName).toBe("winless");
  });

  it("honors a custom minGames", () => {
    const short = r("short", 2, 0);
    expect(rivalryHighlights([short], 2).owns).toBe(short);
  });

  it("sets owns and leaves nemesis null when one opponent qualifies", () => {
    const only = r("solo", 2, 1);
    const out = rivalryHighlights([only, r("brief", 2, 0)]);
    expect(out.owns).toBe(only);
    expect(out.nemesis).toBeNull();
  });

  it("picks best and worst among two qualifiers", () => {
    const out = rivalryHighlights([r("victim", 4, 1), r("tormentor", 0, 5)]);
    expect(out.owns?.opponentName).toBe("victim");
    expect(out.nemesis?.opponentName).toBe("tormentor");
  });

  it("counts a tie as half a win", () => {
    // "drawn" 1-1-1 is .500, above "losing" 1-2 (.333) and below "winning" 2-1 (.667)
    const out = rivalryHighlights([r("drawn", 1, 1, 1), r("losing", 1, 2), r("winning", 2, 1)]);
    expect(out.owns?.opponentName).toBe("winning");
    expect(out.nemesis?.opponentName).toBe("losing");
  });

  it("breaks a win-% tie by more games, then by name", () => {
    // owns: "more" and "fewer" both .500 — more games wins;
    // nemesis: "zed" and "amy" both 0 — same games, name asc picks "amy"
    const out = rivalryHighlights([
      r("fewer", 2, 2),
      r("more", 3, 3),
      r("zed", 0, 3),
      r("amy", 0, 3),
    ]);
    expect(out.owns?.opponentName).toBe("more");
    expect(out.nemesis?.opponentName).toBe("amy");
  });

  it("breaks a worst-record tie by more games, then by name", () => {
    // nemesis: "many" 2-4 and "few" 1-2 both .333 — more games wins;
    // owns: "zoe" and "amy" both 1.000, same games — name asc picks "amy"
    const out = rivalryHighlights([
      r("zoe", 3, 0),
      r("amy", 3, 0),
      r("many", 2, 4),
      r("few", 1, 2),
    ]);
    expect(out.owns?.opponentName).toBe("amy");
    expect(out.nemesis?.opponentName).toBe("many");
  });
});
