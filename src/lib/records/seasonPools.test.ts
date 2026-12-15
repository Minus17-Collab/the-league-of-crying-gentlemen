import { describe, expect, it } from "vitest";
import { isRegularComplete, poolYears, seasonTotalGames } from "./seasonPools";
import type { PoolMatchup, PoolSeason, PoolYears } from "./seasonPools";
import type { TeamWeekResult } from "./types";

function matchup(overrides: Partial<PoolMatchup> = {}): PoolMatchup {
  return {
    season_id: "s2026",
    week: 1,
    is_final: true,
    home_score: 100,
    away_score: 90,
    ...overrides,
  };
}

function season(overrides: Partial<PoolSeason> = {}): PoolSeason {
  return {
    id: "s2026",
    year: 2026,
    is_locked: false,
    regular_weeks: 14,
    ...overrides,
  };
}

function finalRegularMatchups(seasonId: string, throughWeek: number): PoolMatchup[] {
  const rows: PoolMatchup[] = [];
  for (let week = 1; week <= throughWeek; week += 1) {
    for (let gameIndex = 0; gameIndex < 5; gameIndex += 1) {
      rows.push(matchup({ season_id: seasonId, week, home_score: 100 + gameIndex }));
    }
  }
  return rows;
}

function game(overrides: Partial<TeamWeekResult> = {}): TeamWeekResult {
  return {
    franchiseId: "a",
    seasonYear: 2026,
    week: 1,
    points: 100,
    opponentFranchiseId: "b",
    opponentPoints: 90,
    isPlayoff: false,
    ...overrides,
  };
}

describe("isRegularComplete", () => {
  it("treats a locked season as complete even with no matchups", () => {
    expect(isRegularComplete(season({ is_locked: true }), [])).toBe(true);
  });

  it("treats an unlocked season as complete when every regular-season matchup is final with scores", () => {
    expect(isRegularComplete(season(), finalRegularMatchups("s2026", 14))).toBe(true);
  });

  it("rejects an unlocked season when one regular-season matchup is not final", () => {
    const firstWeek9Index = (9 - 1) * 5;
    const rows = finalRegularMatchups("s2026", 14).map((m, index) =>
      index === firstWeek9Index ? { ...m, is_final: false } : m,
    );
    expect(isRegularComplete(season(), rows)).toBe(false);
  });

  it("rejects an unlocked season when one final regular-season matchup is missing a score", () => {
    const firstWeek9Index = (9 - 1) * 5;
    const rows = finalRegularMatchups("s2026", 14).map((m, index) =>
      index === firstWeek9Index ? { ...m, home_score: null } : m,
    );
    expect(isRegularComplete(season(), rows)).toBe(false);
  });

  it("rejects an unlocked season when one final regular-season matchup is missing the away score", () => {
    const firstWeek9Index = (9 - 1) * 5;
    const rows = finalRegularMatchups("s2026", 14).map((m, index) =>
      index === firstWeek9Index ? { ...m, away_score: null } : m,
    );
    expect(isRegularComplete(season(), rows)).toBe(false);
  });

  it("rejects an unlocked season with no matchups in its final regular-season week yet", () => {
    expect(isRegularComplete(season(), finalRegularMatchups("s2026", 13))).toBe(false);
  });

  it("ignores incomplete matchups after the regular season", () => {
    const rows = [
      ...finalRegularMatchups("s2026", 14),
      ...Array.from({ length: 5 }, () => matchup({ week: 15, is_final: false, home_score: null, away_score: null })),
    ];
    expect(isRegularComplete(season(), rows)).toBe(true);
  });
});

describe("poolYears", () => {
  it("groups matchups by season and separates regular-complete years from locked years", () => {
    const seasons = [
      season({ id: "s2024", year: 2024, is_locked: true }),
      season({ id: "s2025", year: 2025, is_locked: true }),
      season({ id: "s2026", year: 2026 }),
      season({ id: "s2027", year: 2027 }),
    ];
    const firstWeek3Index = (3 - 1) * 5;
    const incomplete2027 = finalRegularMatchups("s2027", 14).map((m, index) =>
      index === firstWeek3Index ? { ...m, is_final: false } : m,
    );

    const years = poolYears(seasons, [...finalRegularMatchups("s2026", 14), ...incomplete2027]);

    expect(years.regularCompleteYears).toEqual(new Set([2024, 2025, 2026]));
    expect(years.lockedYears).toEqual(new Set([2024, 2025]));
  });
});

describe("seasonTotalGames", () => {
  it("keeps regular games but drops playoff games for an unlocked regular-complete year", () => {
    const years: PoolYears = { regularCompleteYears: new Set([2026]), lockedYears: new Set<number>() };
    const regular = game({ seasonYear: 2026, week: 1 });
    const playoff = game({ seasonYear: 2026, week: 15, isPlayoff: true });

    expect(seasonTotalGames([regular, playoff], years)).toEqual([regular]);
  });

  it("keeps regular and playoff games for a locked year", () => {
    const years: PoolYears = { regularCompleteYears: new Set([2025]), lockedYears: new Set([2025]) };
    const regular = game({ seasonYear: 2025, week: 1 });
    const playoff = game({ seasonYear: 2025, week: 15, isPlayoff: true });

    expect(seasonTotalGames([regular, playoff], years)).toEqual([regular, playoff]);
  });

  it("drops every game for a year that is neither regular-complete nor locked", () => {
    const years: PoolYears = { regularCompleteYears: new Set<number>(), lockedYears: new Set<number>() };
    const regular = game({ seasonYear: 2027, week: 1 });
    const playoff = game({ seasonYear: 2027, week: 15, isPlayoff: true });

    expect(seasonTotalGames([regular, playoff], years)).toEqual([]);
  });

  it("returns rows in input order", () => {
    const years: PoolYears = { regularCompleteYears: new Set([2025, 2026]), lockedYears: new Set([2025]) };
    const first = game({ franchiseId: "a", seasonYear: 2025, week: 15, isPlayoff: true });
    const dropped = game({ franchiseId: "x", seasonYear: 2027, week: 1 });
    const second = game({ franchiseId: "b", seasonYear: 2026, week: 2 });
    const third = game({ franchiseId: "c", seasonYear: 2025, week: 1 });

    expect(seasonTotalGames([first, dropped, second, third], years)).toEqual([first, second, third]);
  });
});
