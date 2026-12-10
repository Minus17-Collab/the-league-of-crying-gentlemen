import { describe, expect, it } from "vitest";
import type { HeadToHeadCell, HeadToHeadRow } from "@/lib/data/league";
import { flip, highlights, rivalries, shareOf, shortName, verdict } from "./h2h-rivalries";

function cell(wins: number, losses: number, ties = 0, pf = 0, pa = 0): HeadToHeadCell {
  return { wins, losses, ties, pointsFor: pf, pointsAgainst: pa };
}

function row(id: string, name: string, cells: Record<string, HeadToHeadCell>): HeadToHeadRow {
  return {
    franchiseId: id,
    managerName: name,
    isRetired: false,
    matchups: 0,
    totalWins: 0,
    totalLosses: 0,
    totalTies: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    cells: new Map(Object.entries(cells)),
  };
}

// Mirrored cells, as getHeadToHead builds them.
const rows = [
  row("a", "Alice A", { b: cell(5, 0, 0, 600, 500), c: cell(3, 3, 0, 700, 690) }),
  row("b", "Bob B", { a: cell(0, 5, 0, 500, 600), c: cell(1, 1, 1, 300, 310) }),
  row("c", "Cal C", { a: cell(3, 3, 0, 690, 700), b: cell(1, 1, 1, 310, 300) }),
];

describe("rivalries", () => {
  it("lists each pair once, from the side whose name sorts first", () => {
    const list = rivalries(rows);
    expect(list.map((r) => `${r.aId}-${r.bId}`).sort()).toEqual(["a-b", "a-c", "b-c"]);
    const ab = list.find((r) => r.aId === "a" && r.bId === "b");
    expect(ab).toMatchObject({ games: 5, aWins: 5, bWins: 0, aPoints: 600, bPoints: 500 });
  });

  it("skips opponents that are not in the rows (e.g. hidden retired managers)", () => {
    const list = rivalries(rows.filter((r) => r.franchiseId !== "c"));
    expect(list).toHaveLength(1);
  });

  it("skips pairs that never played", () => {
    const list = rivalries([row("x", "X", { y: cell(0, 0) }), row("y", "Y", { x: cell(0, 0) })]);
    expect(list).toEqual([]);
  });
});

describe("flip", () => {
  it("swaps sides and keeps ties and games", () => {
    const [bc] = rivalries(rows).filter((r) => r.aId === "b");
    expect(flip(bc)).toMatchObject({ aId: "c", bId: "b", aWins: 1, bWins: 1, ties: 1, games: 3, aPoints: 310 });
  });
});

describe("shareOf and verdict", () => {
  it("counts ties as half", () => {
    expect(shareOf(1, 1, 2)).toBe(0.5);
    expect(shareOf(0, 0, 0)).toBe(0.5);
  });
  it("labels series from A's side", () => {
    expect(verdict(0, 0, 0)).toBe("Never met");
    expect(verdict(4, 0, 0)).toBe("Owns them");
    expect(verdict(0, 3, 0)).toBe("Owned");
    expect(verdict(3, 1, 0)).toBe("Has their number");
    expect(verdict(2, 0, 0)).toBe("Has the edge"); // under 3 games: no strong labels
    expect(verdict(0, 1, 0)).toBe("Trails");
    expect(verdict(3, 2, 0)).toBe("Has the edge");
    expect(verdict(2, 2, 1)).toBe("Dead even");
    expect(verdict(2, 3, 0)).toBe("Trails");
    expect(verdict(1, 4, 0)).toBe("Can't figure them out");
  });
});

describe("highlights", () => {
  it("picks most played, closest and most lopsided (4+ games for the last two)", () => {
    const h = highlights(rivalries(rows));
    expect(h.mostPlayed && [h.mostPlayed.aId, h.mostPlayed.bId]).toEqual(["a", "c"]);
    expect(h.closest && [h.closest.aId, h.closest.bId]).toEqual(["a", "c"]);
    expect(h.mostLopsided && [h.mostLopsided.aId, h.mostLopsided.bId]).toEqual(["a", "b"]);
  });

  it("returns the lopsided series from the winner's side", () => {
    const flipped = [
      row("a", "Alice A", { b: cell(0, 4) }),
      row("b", "Bob B", { a: cell(4, 0) }),
    ];
    const h = highlights(rivalries(flipped));
    expect(h.mostLopsided).toMatchObject({ aId: "b", aWins: 4, bWins: 0 });
  });

  it("breaks ties: closest and most played prefer more games, lopsided prefers more games at the same ratio", () => {
    const t = [
      row("a", "A", { b: cell(2, 2), c: cell(4, 0), d: cell(3, 3) }),
      row("b", "B", { a: cell(2, 2) }),
      row("c", "C", { a: cell(0, 4), d: cell(5, 0) }),
      row("d", "D", { a: cell(3, 3), c: cell(0, 5) }),
    ];
    const h = highlights(rivalries(t));
    expect(h.closest && [h.closest.aId, h.closest.bId]).toEqual(["a", "d"]);
    expect(h.mostPlayed && [h.mostPlayed.aId, h.mostPlayed.bId]).toEqual(["a", "d"]);
    expect(h.mostLopsided).toMatchObject({ aId: "c", bId: "d", aWins: 5 });
  });

  it("leaves closest and lopsided empty when no pair has 4 games", () => {
    const h = highlights(rivalries([row("a", "A", { b: cell(1, 1) }), row("b", "B", { a: cell(1, 1) })]));
    expect(h.mostPlayed).toBeDefined();
    expect(h.closest).toBeUndefined();
    expect(h.mostLopsided).toBeUndefined();
  });
});

describe("shortName", () => {
  it("keeps the first name and last initial", () => {
    expect(shortName("Trevon Benjamin")).toBe("Trevon B.");
    expect(shortName("jacob  grant")).toBe("jacob G.");
    expect(shortName("Zack")).toBe("Zack");
  });
});
