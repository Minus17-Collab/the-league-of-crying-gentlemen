import { describe, expect, it } from "vitest";
import type { PlayoffBracketTeam, PlayoffMatchup } from "@/lib/data/league";
import { layoutBracket } from "./layout";

type Slot = [name: string, seed: number | null] | null;

function team(name: string, seed: number | null): PlayoffBracketTeam {
  return {
    teamId: `t-${name.toLowerCase()}`,
    franchiseId: `f-${name.toLowerCase()}`,
    name: `Team ${name}`,
    managerName: name,
    seed,
    score: null,
  };
}

function game(
  week: number,
  home: Slot,
  away: Slot,
  isChampionship = false,
): PlayoffMatchup {
  return {
    week,
    isChampionship,
    isFinal: true,
    home: home ? team(home[0], home[1]) : null,
    away: away ? team(away[0], away[1]) : null,
  };
}

/** "Brent-Bryan" style label so expectations read like the plan's fixtures. */
function label(m: PlayoffMatchup): string {
  return [m.home, m.away].map((t) => t?.managerName ?? "?").join("-");
}

// The real 2025 winners bracket (8 teams): wk15 quarterfinals,
// wk16 semifinals, wk17 final.
const R1_2025 = [
  game(15, ["Brent", 1], ["Bryan", 9]),
  game(15, ["Zack", 2], ["Kendall", 8]),
  game(15, ["Trent", 3], ["Trevon", 6]),
  game(15, ["Marcus", 5], ["Bradly", 4]),
];
const R2_2025 = [
  game(16, ["Brent", 1], ["Trevon", 6]),
  game(16, ["Zack", 2], ["Bradly", 4]),
];
const R3_2025 = [game(17, ["Bradly", 4], ["Trevon", 6], true)];

describe("layoutBracket", () => {
  it("2025: pairs quarterfinals under their semifinal, best seed first", () => {
    // Round 1 comes back in arbitrary week order — feed it shuffled.
    const shuffled = [R1_2025[2], R1_2025[0], R1_2025[3], R1_2025[1]];
    const { rounds, links } = layoutBracket([shuffled, R2_2025, R3_2025]);
    expect(links).toEqual(["pair", "pair"]);
    expect(rounds[2].map(label)).toEqual(["Bradly-Trevon"]);
    expect(rounds[1].map(label)).toEqual(["Brent-Trevon", "Zack-Bradly"]);
    expect(rounds[0].map(label)).toEqual([
      "Brent-Bryan",
      "Trent-Trevon",
      "Zack-Kendall",
      "Marcus-Bradly",
    ]);
  });

  it("2025: a reversed semifinal round still sorts best seed first", () => {
    const reversed = [R2_2025[1], R2_2025[0]];
    const { rounds, links } = layoutBracket([R1_2025, reversed, R3_2025]);
    expect(links).toEqual(["pair", "pair"]);
    expect(rounds[1].map(label)).toEqual(["Brent-Trevon", "Zack-Bradly"]);
    expect(rounds[0].map(label)).toEqual([
      "Brent-Bryan",
      "Trent-Trevon",
      "Zack-Kendall",
      "Marcus-Bradly",
    ]);
  });

  it("2024: quarterfinal order follows the semifinal feeders", () => {
    const r1 = [
      game(15, ["Bradly", 1], ["Trevon", 10]),
      game(15, ["Brent", 2], ["Lucas", 5]),
      game(15, ["Marcus", 3], ["Leah", 8]),
      game(15, ["Kendall", 6], ["Trent", 4]),
    ];
    const r2 = [
      game(16, ["Brent", 2], ["Trevon", 10]),
      game(16, ["Trent", 4], ["Leah", 8]),
    ];
    const r3 = [game(17, ["Brent", 2], ["Leah", 8], true)];
    const { rounds, links } = layoutBracket([r1, r2, r3]);
    expect(links).toEqual(["pair", "pair"]);
    expect(rounds[0].map(label)).toEqual([
      "Bradly-Trevon",
      "Brent-Lucas",
      "Marcus-Leah",
      "Kendall-Trent",
    ]);
  });

  it("2023 shape (first-round byes): straight then pair", () => {
    const r1 = [
      game(15, ["Marcus", 3], ["Zack", 6]),
      game(15, ["Lucas", 4], ["Kendall", 5]),
    ];
    const r2 = [
      game(16, ["Trevon", 1], ["Lucas", 4]),
      game(16, ["Bryan", 2], ["Marcus", 3]),
    ];
    const r3 = [game(17, ["Bryan", 2], ["Lucas", 4], true)];
    const { rounds, links } = layoutBracket([r1, r2, r3]);
    expect(links).toEqual(["straight", "pair"]);
    expect(rounds[1].map(label)).toEqual(["Trevon-Lucas", "Bryan-Marcus"]);
    expect(rounds[0].map(label)).toEqual(["Lucas-Kendall", "Marcus-Zack"]);
  });

  it("mid-playoffs: a lone round gets no links and keeps its order", () => {
    const { rounds, links } = layoutBracket([R1_2025]);
    expect(links).toEqual([]);
    expect(rounds[0].map(label)).toEqual(R1_2025.map(label));
  });

  it("a child with three feeders makes the link null", () => {
    const r1 = [
      game(15, ["A", 1], ["X", 8]),
      game(15, ["B", 2], ["Y", 7]),
      game(15, ["A", 1], ["Z", 6]),
    ];
    const r2 = [game(16, ["A", 1], ["B", 2])];
    const { links } = layoutBracket([r1, r2]);
    expect(links).toEqual([null]);
  });

  it("a game that feeds nothing makes the link null", () => {
    const r1 = [game(15, ["A", 1], ["B", 8]), game(15, ["C", 2], ["D", 7])];
    const r2 = [game(16, ["A", 1], ["E", 4])];
    const { links } = layoutBracket([r1, r2]);
    expect(links).toEqual([null]);
  });

  it("a null team slot does not break anything", () => {
    const r1 = [game(15, ["A", 1], null), game(15, ["C", 3], ["D", 5])];
    const r2 = [game(16, ["A", 1], ["C", 3])];
    const { rounds, links } = layoutBracket([r1, r2]);
    expect(links).toEqual(["pair"]);
    expect(rounds[0].map(label)).toEqual(["A-?", "C-D"]);
  });

  it("more than three rounds never draws lines", () => {
    const r4 = [game(18, ["Brent", 1], ["Trevon", 6])];
    const { links } = layoutBracket([R1_2025, R2_2025, R3_2025, r4]);
    expect(links).toEqual([null, null, null]);
  });
});
