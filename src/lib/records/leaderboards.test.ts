import { describe, expect, it } from "vitest";
import { careerRecords, highestSingleWeek, longestLosingStreak, seasonTotals, highestScoringSeason } from "./engine";
import { agreesWithRecord, allTimeLeaderboards, computedLeaderboards, DRAFTER_RECORDS, drafterLeaderboards, rankTop, SINGLE_GAME_RECORDS, singleGameLeaderboards } from "./leaderboards";
import type { DrafterCareer } from "@/lib/draft/summary";
import type { TeamWeekResult } from "./types";

function game(franchiseId: string, seasonYear: number, week: number, points: number, opponentFranchiseId: string, opponentPoints: number, isPlayoff = false): TeamWeekResult {
  return { franchiseId, seasonYear, week, points, opponentFranchiseId, opponentPoints, isPlayoff };
}

/** Both sides of one matchup, as the loader builds them. */
function matchup(seasonYear: number, week: number, a: string, ap: number, b: string, bp: number, isPlayoff = false): TeamWeekResult[] {
  return [game(a, seasonYear, week, ap, b, bp, isPlayoff), game(b, seasonYear, week, bp, a, ap, isPlayoff)];
}

describe("rankTop", () => {
  const c = (id: string, value: number) => ({ franchiseId: id, value, context: {} });

  it("ranks best first in either direction", () => {
    expect(rankTop([c("a", 1), c("b", 3), c("c", 2)], "desc").map((e) => e.franchiseId)).toEqual(["b", "c", "a"]);
    expect(rankTop([c("a", 1), c("b", 3), c("c", 2)], "asc").map((e) => e.franchiseId)).toEqual(["a", "c", "b"]);
  });

  it("uses competition ranking for ties and keeps a tie at the cutoff", () => {
    const out = rankTop([c("a", 9), c("b", 8), c("c", 8), c("d", 7), c("e", 7), c("f", 6)], "desc", 4);
    expect(out.map((e) => [e.franchiseId, e.rank])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 2],
      ["d", 4],
      ["e", 4],
    ]);
  });

  it("stops after n ranks", () => {
    expect(rankTop([1, 2, 3, 4, 5, 6, 7].map((v) => c(`f${v}`, v)), "desc")).toHaveLength(5);
  });
});

describe("careerRecords", () => {
  it("counts regular-season wins, losses and ties and ignores playoffs", () => {
    const games = [
      ...matchup(2024, 1, "a", 100, "b", 90),
      ...matchup(2024, 2, "a", 80, "b", 80),
      ...matchup(2024, 15, "a", 70, "b", 120, true),
    ];
    const byId = new Map(careerRecords(games).map((r) => [r.franchiseId, r]));
    expect(byId.get("a")).toMatchObject({ wins: 1, losses: 0, ties: 1, games: 2, winPct: 0.75 });
    expect(byId.get("b")).toMatchObject({ wins: 0, losses: 1, ties: 1, games: 2, winPct: 0.25 });
  });
});

describe("allTimeLeaderboards", () => {
  const completed = [
    ...matchup(2024, 1, "a", 150, "b", 90),
    ...matchup(2024, 2, "a", 140, "c", 60),
    ...matchup(2024, 3, "b", 110, "c", 100),
    ...matchup(2024, 15, "a", 170, "b", 95, true),
  ];
  // An in-progress season's final week counts for single-week boards only.
  const weekly = [...completed, ...matchup(2025, 1, "c", 200, "b", 40)];
  const boards = allTimeLeaderboards(completed, weekly);

  it("agrees with the engine's own record for the #1 spot", () => {
    const regular = completed.filter((g) => !g.isPlayoff);
    const record = highestScoringSeason(seasonTotals(regular));
    const board = boards.get("alltime_highest_scoring_season") ?? [];
    expect(board[0]).toMatchObject({ rank: 1, franchiseId: "a", value: record.value });
  });

  it("uses weekly games for single-week boards and completed games for season boards", () => {
    expect(boards.get("alltime_highest_single_week_regular")?.[0]).toMatchObject({ franchiseId: "c", value: 200 });
    expect(boards.get("alltime_lowest_single_week_regular")?.[0]).toMatchObject({ franchiseId: "b", value: 40 });
    expect(highestSingleWeek(weekly.filter((g) => !g.isPlayoff)).value).toBe(200);
    // 2025 is not in completed, so c's season total is only 2024's.
    const lowest = boards.get("alltime_lowest_scoring_season") ?? [];
    expect(lowest[0]).toMatchObject({ franchiseId: "c", value: 160 });
  });

  it("keeps playoff games out of regular-season boards and in playoff ones", () => {
    expect(boards.get("alltime_highest_single_week_playoff")?.[0]).toMatchObject({ franchiseId: "a", value: 170 });
    expect(boards.get("alltime_highest_scoring_season")?.[0].value).toBe(290);
  });

  it("matches the engine on streaks", () => {
    const regular = completed.filter((g) => !g.isPlayoff);
    const record = longestLosingStreak(regular);
    const board = boards.get("alltime_longest_losing_streak") ?? [];
    expect(board.filter((e) => e.rank === 1).map((e) => e.franchiseId).sort()).toEqual(
      record.holders.map((h) => h.franchiseId).sort(),
    );
  });

  it("requires 14 games for win percentage", () => {
    expect(boards.get("alltime_best_win_percentage")).toEqual([]);
  });
});

describe("agreesWithRecord", () => {
  const board = [
    { rank: 1, franchiseId: "a", value: 10, context: {} },
    { rank: 1, franchiseId: "b", value: 10, context: {} },
    { rank: 3, franchiseId: "c", value: 9, context: {} },
  ];
  it("passes when value and holders match", () => {
    expect(agreesWithRecord(board, 10.004, ["b", "a"])).toBe(true);
  });
  it("fails on a different value, a missing co-holder or an empty board", () => {
    expect(agreesWithRecord(board, 10.5, ["a", "b"])).toBe(false);
    expect(agreesWithRecord(board, 10, ["a"])).toBe(false);
    expect(agreesWithRecord([], 10, ["a"])).toBe(false);
  });
});

describe("allTimeLeaderboards direction and input per record", () => {
  // Four managers over a full 14-week season, two games a week, with a
  // fixed pseudo-random wobble so luck and schedules aren't all equal.
  // Strength order a > b > c > d, so a should top the good boards and d
  // the bad ones.
  const base: Record<string, number> = { a: 150, b: 120, c: 100, d: 70 };
  let seed = 7;
  const wobble = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return (seed % 4000) / 100 - 20; // -20..+20
  };
  const pairs = [
    [["a", "b"], ["c", "d"]],
    [["a", "c"], ["b", "d"]],
    [["a", "d"], ["b", "c"]],
  ];
  const completed: TeamWeekResult[] = [];
  for (let week = 1; week <= 14; week++) {
    for (const [x, y] of pairs[(week - 1) % 3]) {
      completed.push(...matchup(2024, week, x, base[x] + wobble(), y, base[y] + wobble()));
    }
  }
  completed.push(...matchup(2024, 15, "a", 140, "b", 80, true), ...matchup(2024, 15, "c", 90, "d", 55, true));
  // A later, still-running season: only for single-week boards. d wins.
  const weekly = [...completed, ...matchup(2025, 1, "d", 31, "a", 30)];
  const boards = allTimeLeaderboards(completed, weekly);
  const first = (key: string) => boards.get(key)?.[0];
  const last = (key: string) => {
    const b = boards.get(key) ?? [];
    return b[b.length - 1];
  };

  it("puts the strongest manager first on the good boards and the weakest on the bad ones", () => {
    expect(first("alltime_highest_scoring_season")?.franchiseId).toBe("a");
    expect(first("alltime_lowest_scoring_season")?.franchiseId).toBe("d");
    expect(first("alltime_highest_scoring_playoff_run")?.franchiseId).toBe("a");
    expect(first("alltime_highest_single_week_playoff")).toMatchObject({ franchiseId: "a", value: 140 });
    expect(first("alltime_lowest_single_week_playoff")).toMatchObject({ franchiseId: "d", value: 55 });
    expect(first("alltime_most_regular_season_wins")?.franchiseId).toBe("a");
    expect(first("alltime_most_regular_season_losses")?.franchiseId).toBe("d");
    expect(first("alltime_best_win_percentage")?.franchiseId).toBe("a");
    expect(first("alltime_longest_win_streak")?.franchiseId).toBe("a");
    expect(first("alltime_longest_losing_streak")?.franchiseId).toBe("d");
  });

  it("ranks every two-sided board the right way round", () => {
    const desc = [
      "alltime_highest_scoring_season",
      "alltime_highest_single_week_regular",
      "alltime_best_avg_margin_of_victory",
      "alltime_worst_avg_margin_of_defeat",
      "alltime_luckiest_season",
      "alltime_toughest_schedule",
      "alltime_most_regular_season_wins",
      "alltime_most_regular_season_losses",
    ];
    const asc = [
      "alltime_lowest_scoring_season",
      "alltime_lowest_single_week_regular",
      "alltime_unluckiest_season",
      "alltime_easiest_schedule",
    ];
    for (const key of desc) expect(first(key)?.value ?? NaN, key).toBeGreaterThan(last(key)?.value ?? NaN);
    for (const key of asc) expect(first(key)?.value ?? NaN, key).toBeLessThan(last(key)?.value ?? NaN);
  });

  it("feeds career boards completed seasons only, single-week boards the running season too", () => {
    const losses = boards.get("alltime_most_regular_season_losses") ?? [];
    const aLosses = completed.filter((g) => g.franchiseId === "a" && !g.isPlayoff && g.points < g.opponentPoints).length;
    expect(losses.find((e) => e.franchiseId === "a")?.value ?? 0).toBe(aLosses);
    expect(first("alltime_lowest_single_week_regular")).toMatchObject({ franchiseId: "a", value: 30 });
  });

  it("includes every manager with 14+ games in win percentage", () => {
    const pct = boards.get("alltime_best_win_percentage") ?? [];
    expect(pct.map((e) => e.franchiseId).sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("agreesWithRecord at stored precision", () => {
  it("matches a two-decimal stored value against the full-precision #1", () => {
    const board = [{ rank: 1, franchiseId: "a", value: 22 / 28, context: {} }];
    expect(agreesWithRecord(board, 0.79, ["a"])).toBe(true);
    expect(agreesWithRecord(board, 0.78, ["a"])).toBe(false);
  });
});

describe("singleGameLeaderboards", () => {
  const games = [
    ...matchup(2024, 1, "a", 150, "b", 80), // blowout 70, shootout 230
    ...matchup(2024, 2, "a", 101, "c", 100), // narrowest 1
    ...matchup(2024, 3, "b", 140, "c", 139.5), // heartbreak: c lost with 139.5, closer: 0.5
    ...matchup(2024, 4, "c", 60, "b", 55), // stolen win 60, snoozer 115
    ...matchup(2024, 5, "a", 90, "b", 90), // tie: no win or loss
    ...matchup(2024, 15, "a", 200, "c", 10, true), // playoff: ignored
  ];
  const boards = singleGameLeaderboards(games);
  const top = (k: string) => boards.get(k)?.[0];

  it("ranks each record from the right side of the game", () => {
    expect(top("game_biggest_blowout")).toMatchObject({ franchiseId: "a", value: 70 });
    expect(top("game_narrowest_win")).toMatchObject({ franchiseId: "b", value: 0.5 });
    expect(top("game_heartbreak_loss")).toMatchObject({ franchiseId: "c", value: 139.5 });
    expect(top("game_stolen_win")).toMatchObject({ franchiseId: "c", value: 60 });
    expect(top("game_shootout")).toMatchObject({ value: 279.5 });
    expect(top("game_snoozer")).toMatchObject({ value: 115 });
  });

  it("marks combined-score games as matchups carrying both teams", () => {
    expect(top("game_shootout")).toMatchObject({ franchiseId: "b", context: { matchup: true, opponentFranchiseId: "c" } });
    expect(top("game_snoozer")).toMatchObject({ franchiseId: "c", context: { matchup: true, opponentFranchiseId: "b" } });
    expect(top("game_biggest_blowout")?.context.matchup).toBeUndefined();
  });

  it("flags only shootout and snoozer as matchups, and snoozer as shame", () => {
    const byKey = new Map(SINGLE_GAME_RECORDS.map((d) => [d.key, d]));
    expect(SINGLE_GAME_RECORDS.filter((d) => d.matchup).map((d) => d.key)).toEqual(["game_shootout", "game_snoozer"]);
    expect(byKey.get("game_snoozer")?.shame).toBe(true);
    expect(byKey.get("game_shootout")?.shame).toBe(false);
  });

  it("counts each game once for combined scores and skips ties for win/loss records", () => {
    expect(boards.get("game_shootout")).toHaveLength(5);
    expect(new Set(boards.get("game_shootout")?.map((e) => `${e.context.seasonYear}-${e.context.week}`)).size).toBe(5);
    expect(boards.get("game_biggest_blowout")?.some((e) => e.context.week === 5)).toBe(false);
    expect(boards.get("game_heartbreak_loss")?.some((e) => e.context.week === 5)).toBe(false);
  });

  it("ignores playoff games", () => {
    expect(boards.get("game_biggest_blowout")?.some((e) => e.context.week === 15)).toBe(false);
  });
});

describe("computedLeaderboards", () => {
  // 14 regular-season weeks: a beats b, c beats d, each week. a/c win
  // every game, b/d lose every game; e plays only 2 games (under the
  // 14-game minimum). Scores differ so career totals are distinct.
  const regular: TeamWeekResult[] = [];
  for (let w = 1; w <= 14; w++) {
    regular.push(...matchup(2024, w, "a", 120, "b", 90));
    regular.push(...matchup(2024, w, "c", 110, "d", 100));
  }
  regular.push(...matchup(2024, 1, "e", 10, "x", 20), ...matchup(2024, 2, "e", 10, "x", 20));
  // A second season for a, b and c only; d stays a one-season manager.
  regular.push(...matchup(2025, 1, "a", 100, "b", 95), ...matchup(2025, 2, "c", 100, "f", 1));
  const playoffs = [
    // b: 3-game run totalling 150; a: 3-game run totalling 300; d: 2-game run totalling 40 (too short).
    ...matchup(2024, 15, "b", 50, "c", 40, true),
    ...matchup(2024, 16, "b", 50, "a", 60, true),
    ...matchup(2024, 17, "b", 50, "a", 120, true),
    ...matchup(2024, 15, "d", 20, "a", 120, true),
    ...matchup(2024, 16, "d", 20, "c", 30, true),
  ];
  const boards = computedLeaderboards([...regular, ...playoffs]);
  const ids = (k: string) => boards.get(k)?.map((e) => e.franchiseId);

  it("ranks career regular-season points; most needs 14 games, fewest needs 2 seasons", () => {
    expect(ids("career_most_points")).toEqual(["a", "c", "d", "b"]);
    expect(boards.get("career_most_points")?.[0]?.value).toBe(120 * 14 + 100);
    expect(ids("career_fewest_points")).toEqual(["b", "c", "a"]);
  });

  it("ranks worst win percentage lowest first among managers with 2+ seasons", () => {
    expect(boards.get("alltime_worst_win_percentage")?.map((e) => [e.franchiseId, e.rank])).toEqual([
      ["b", 1],
      ["a", 2],
      ["c", 2],
    ]);
    expect(boards.get("alltime_worst_win_percentage")?.[0]?.value).toBe(0);
  });

  it("ranks lowest playoff runs among runs of at least 3 games", () => {
    expect(boards.get("alltime_lowest_scoring_playoff_run")?.map((e) => [e.franchiseId, e.value, e.context.games])).toEqual([
      ["b", 150, 3],
      ["a", 300, 3],
    ]);
  });
});

describe("drafterLeaderboards", () => {
  const career = (id: string, meanPercentile: number, drafts = 2, totalVoe = 0): DrafterCareer => ({
    franchiseId: id,
    managerName: id,
    drafts,
    meanPercentile,
    totalVoe,
  });

  it("ranks the best drafter by mean percentile desc and the worst asc", () => {
    const boards = drafterLeaderboards([career("a", 0.9), career("b", 0.5), career("c", 0.1)]);
    expect(boards.get("career_best_drafter")?.map((e) => e.franchiseId)).toEqual(["a", "b", "c"]);
    expect(boards.get("career_worst_drafter")?.map((e) => e.franchiseId)).toEqual(["c", "b", "a"]);
  });

  it("carries drafts and draftVoe in context and gives ties the same rank", () => {
    const boards = drafterLeaderboards([
      career("a", 0.8, 3, 12.3),
      career("b", 0.8, 4, -5),
      career("c", 0.2, 2, -30),
    ]);
    const best = boards.get("career_best_drafter") ?? [];
    expect(best.map((e) => e.rank)).toEqual([1, 1, 3]);
    expect(best[0]?.context).toMatchObject({ drafts: 3, draftVoe: 12.3 });
    expect(boards.get("career_worst_drafter")?.[0]?.context).toMatchObject({ drafts: 2, draftVoe: -30 });
  });

  it("defines both records in the career section, worst as shame", () => {
    const byKey = new Map(DRAFTER_RECORDS.map((d) => [d.key, d]));
    expect(byKey.get("career_best_drafter")).toMatchObject({
      title: "Best Drafter",
      direction: "desc",
      shame: false,
      section: "career",
    });
    expect(byKey.get("career_worst_drafter")).toMatchObject({
      title: "Worst Drafter",
      direction: "asc",
      shame: true,
      section: "career",
    });
  });
});
