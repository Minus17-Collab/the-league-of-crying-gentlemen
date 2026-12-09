import { describe, expect, it } from "vitest";
import {
  checkFinalMatchupsHaveScores,
  checkFranchiseGuids,
  checkLineupPointsFilled,
  checkLockedSeasonChampionship,
  checkRegularSeasonMatchupCounts,
  checkStarterSumsMatchScores,
  checkTransactionCountNotDropped,
  finalWeeks,
  maxTransactionCounts,
  transactionCountFromSyncMessage,
  type FranchiseRow,
  type LineupRow,
  type MatchupRow,
  type SeasonRow,
  type TeamRow,
} from "./checks";

// A healthy 4-team season: 2 regular-season matchups in week 1 (final),
// week 2 in progress, and a locked season with one championship.
const seasons: SeasonRow[] = [
  { id: "s25", year: 2025, is_locked: true, regular_weeks: 14 },
  { id: "s26", year: 2026, is_locked: false, regular_weeks: 14 },
];
const teams: TeamRow[] = ["a", "b", "c", "d"].flatMap((t) => [
  { id: `${t}25`, season_id: "s25", franchise_id: `f${t}`, name: `Team ${t.toUpperCase()}` },
  { id: `${t}26`, season_id: "s26", franchise_id: `f${t}`, name: `Team ${t.toUpperCase()}` },
]);
const franchises: FranchiseRow[] = ["a", "b", "c", "d"].map((t) => ({
  id: `f${t}`,
  display_name: t.toUpperCase(),
  espn_owner_ids: [`{guid-${t}}`],
}));

function m(partial: Partial<MatchupRow> & Pick<MatchupRow, "id" | "season_id" | "week">): MatchupRow {
  return {
    home_team_id: "a26",
    away_team_id: "b26",
    home_score: 100,
    away_score: 90,
    is_playoff: false,
    is_championship: false,
    is_final: true,
    ...partial,
  };
}

const matchups: MatchupRow[] = [
  m({ id: "m1", season_id: "s26", week: 1, home_team_id: "a26", away_team_id: "b26", home_score: 30, away_score: 25 }),
  m({ id: "m2", season_id: "s26", week: 1, home_team_id: "c26", away_team_id: "d26", home_score: 20, away_score: 10 }),
  m({ id: "m3", season_id: "s26", week: 2, home_team_id: "a26", away_team_id: "c26", is_final: false, home_score: 0, away_score: 0 }),
  m({ id: "m4", season_id: "s26", week: 2, home_team_id: "b26", away_team_id: "d26", is_final: false, home_score: 0, away_score: 0 }),
  m({ id: "c1", season_id: "s25", week: 17, home_team_id: "a25", away_team_id: "b25", is_playoff: true, is_championship: true }),
];

const lineups: LineupRow[] = [
  { team_id: "a26", week: 1, is_starter: true, points: 10 },
  { team_id: "a26", week: 1, is_starter: true, points: 20 },
  { team_id: "a26", week: 1, is_starter: false, points: 7 },
  { team_id: "b26", week: 1, is_starter: true, points: 25 },
  { team_id: "c26", week: 1, is_starter: true, points: 20 },
  { team_id: "d26", week: 1, is_starter: true, points: 10 },
  { team_id: "a25", week: 17, is_starter: true, points: 100 },
  { team_id: "b25", week: 17, is_starter: true, points: 90 },
  // Week 2 is in progress: nulls here must not be reported.
  { team_id: "a26", week: 2, is_starter: true, points: null },
];

describe("healthy data", () => {
  it("passes every rule", () => {
    expect(checkRegularSeasonMatchupCounts(seasons, teams, matchups)).toEqual([]);
    expect(checkFinalMatchupsHaveScores(seasons, matchups)).toEqual([]);
    expect(checkLineupPointsFilled(seasons, teams, matchups, lineups)).toEqual([]);
    expect(checkStarterSumsMatchScores(seasons, teams, matchups, lineups)).toEqual([]);
    expect(checkLockedSeasonChampionship(seasons, matchups)).toEqual([]);
    expect(checkFranchiseGuids(seasons, teams, franchises)).toEqual([]);
  });
});

describe("finalWeeks", () => {
  it("includes a week only when every matchup in it is final", () => {
    expect([...finalWeeks(matchups)].sort()).toEqual(["s25:17", "s26:1"]);
  });

  it("excludes a week still waiting on its Monday game", () => {
    const partly = [
      m({ id: "p1", season_id: "s26", week: 3, is_final: true }),
      m({ id: "p2", season_id: "s26", week: 3, is_final: false }),
    ];
    expect(finalWeeks(partly).has("s26:3")).toBe(false);
  });
});

describe("checkRegularSeasonMatchupCounts", () => {
  it("fires on a duplicated matchup (an overlapping sync, F-05/F-06)", () => {
    const bad = [...matchups, m({ id: "dup", season_id: "s26", week: 1 })];
    expect(checkRegularSeasonMatchupCounts(seasons, teams, bad)).toEqual([
      { rule: "matchup_count", message: "2026 week 1: 3 regular-season matchups, expected 2" },
    ]);
  });

  it("fires on a missing matchup (a failed delete-then-insert)", () => {
    const bad = matchups.filter((x) => x.id !== "m2");
    expect(checkRegularSeasonMatchupCounts(seasons, teams, bad)).toHaveLength(1);
  });

  it("fires when a whole week between synced weeks is missing", () => {
    const bad = [
      ...matchups,
      m({ id: "w3a", season_id: "s26", week: 3, home_team_id: "a26", away_team_id: "d26" }),
      m({ id: "w3b", season_id: "s26", week: 3, home_team_id: "b26", away_team_id: "c26" }),
    ].filter((x) => x.week !== 2 || x.season_id !== "s26");
    expect(checkRegularSeasonMatchupCounts(seasons, teams, bad)).toEqual([
      { rule: "matchup_count", message: "2026 week 2: no regular-season matchups, but later weeks have them" },
    ]);
  });

  it("fires when week 1 is missing", () => {
    const bad = matchups.filter((x) => !(x.season_id === "s26" && x.week === 1));
    expect(checkRegularSeasonMatchupCounts(seasons, teams, bad)).toEqual([
      { rule: "matchup_count", message: "2026 week 1: no regular-season matchups, but later weeks have them" },
    ]);
  });

  it("checks gaps only up to regular_weeks", () => {
    const short = (regular_weeks: number): SeasonRow[] => [{ id: "s26", year: 2026, is_locked: false, regular_weeks }];
    const rows = [
      m({ id: "a1", season_id: "s26", week: 1, home_team_id: "a26", away_team_id: "b26" }),
      m({ id: "a2", season_id: "s26", week: 1, home_team_id: "c26", away_team_id: "d26" }),
      m({ id: "a3", season_id: "s26", week: 3, home_team_id: "a26", away_team_id: "c26" }),
      m({ id: "a4", season_id: "s26", week: 3, home_team_id: "b26", away_team_id: "d26" }),
    ];
    const t26 = teams.filter((t) => t.season_id === "s26");
    expect(checkRegularSeasonMatchupCounts(short(2), t26, rows)).toEqual([
      { rule: "matchup_count", message: "2026 week 2: no regular-season matchups, but later weeks have them" },
    ]);
    expect(checkRegularSeasonMatchupCounts(short(1), t26, rows)).toEqual([]);
  });

  it("ignores playoff weeks", () => {
    const extra = [...matchups, m({ id: "p2", season_id: "s25", week: 17, is_playoff: true })];
    expect(checkRegularSeasonMatchupCounts(seasons, teams, extra)).toEqual([]);
  });
});

describe("checkFinalMatchupsHaveScores", () => {
  it("fires on a final matchup with a null score", () => {
    const bad = [...matchups, m({ id: "x", season_id: "s26", week: 3, away_score: null })];
    expect(checkFinalMatchupsHaveScores(seasons, bad)).toEqual([
      { rule: "final_matchup_scores", message: "2026 week 3: final matchup x is missing a score" },
    ]);
  });

  it("does not report a null score on a matchup still in progress", () => {
    const live = [...matchups, m({ id: "y", season_id: "s26", week: 3, away_score: null, is_final: false })];
    expect(checkFinalMatchupsHaveScores(seasons, live)).toEqual([]);
  });
});

describe("checkLineupPointsFilled", () => {
  it("fires on null points in a final week (F-03), counting bench rows too", () => {
    const bad = [
      ...lineups,
      { team_id: "b26", week: 1, is_starter: false, points: null },
      { team_id: "c26", week: 1, is_starter: true, points: null },
    ];
    expect(checkLineupPointsFilled(seasons, teams, matchups, bad)).toEqual([
      { rule: "lineup_points_null", message: "2026 week 1: 2 lineup rows have no points" },
    ]);
  });

  it("does not report nulls in a week that is only partly final", () => {
    const partly = [
      ...matchups,
      m({ id: "p1", season_id: "s26", week: 3, home_team_id: "a26", away_team_id: "b26", is_final: true }),
      m({ id: "p2", season_id: "s26", week: 3, home_team_id: "c26", away_team_id: "d26", is_final: false }),
    ];
    const rows = [
      ...lineups,
      ...["a26", "b26", "c26", "d26"].map((t) => ({ team_id: t, week: 3, is_starter: true, points: null })),
    ];
    expect(checkLineupPointsFilled(seasons, teams, partly, rows)).toEqual([]);
  });

  it("fires when a team has rows in other weeks but none in this final week", () => {
    const bad = [
      ...lineups.filter((l) => !(l.team_id === "c26" && l.week === 1)),
      { team_id: "c26", week: 2, is_starter: true, points: 5 },
    ];
    expect(checkLineupPointsFilled(seasons, teams, matchups, bad)).toEqual([
      { rule: "lineup_missing", message: '2026 week 1: "Team C" (team c26) has no lineup rows' },
    ]);
  });

  it("reports all-null rows as missing points, not as missing rows (today's 2026 state)", () => {
    const nulls = lineups.map((l) => (l.team_id === "d26" && l.week === 1 ? { ...l, points: null } : l));
    expect(checkLineupPointsFilled(seasons, teams, matchups, nulls)).toEqual([
      { rule: "lineup_points_null", message: "2026 week 1: 1 lineup rows have no points" },
    ]);
  });

  it("falls back to the team id when the team isn't in the team list", () => {
    const extra = [...matchups, m({ id: "u1", season_id: "s26", week: 1, home_team_id: "a26", away_team_id: "unknown" })];
    const out = checkLineupPointsFilled(seasons, teams, extra, lineups);
    expect(out.map((v) => v.message)).toContain("2026 week 1: team unknown has no lineup rows");
  });

  it("fires when a team in a final week has no lineup rows at all", () => {
    const bad = lineups.filter((l) => !(l.team_id === "d26" && l.week === 1));
    expect(checkLineupPointsFilled(seasons, teams, matchups, bad)).toEqual([
      { rule: "lineup_missing", message: '2026 week 1: "Team D" (team d26) has no lineup rows' },
    ]);
  });
});

describe("checkStarterSumsMatchScores", () => {
  it("fires when starters don't add up to the matchup score", () => {
    const bad = lineups.map((l) => (l.team_id === "b26" && l.week === 1 ? { ...l, points: 24 } : l));
    const out = checkStarterSumsMatchScores(seasons, teams, matchups, bad);
    expect(out).toHaveLength(1);
    expect(out[0].message).toContain("starters sum to 24.00 but the matchup score is 25.00");
  });

  it("tolerates a 0.01 rounding difference", () => {
    const close = lineups.map((l) => (l.team_id === "b26" && l.week === 1 ? { ...l, points: 25.01 } : l));
    expect(checkStarterSumsMatchScores(seasons, teams, matchups, close)).toEqual([]);
  });

  it("leaves teams with null starter points to the null-points rule", () => {
    const withNull = lineups.map((l) => (l.team_id === "b26" && l.week === 1 ? { ...l, points: null } : l));
    expect(checkStarterSumsMatchScores(seasons, teams, matchups, withNull)).toEqual([]);
  });

  it("skips matchups that aren't final", () => {
    const live = [
      ...matchups,
      m({ id: "l1", season_id: "s26", week: 3, home_team_id: "a26", away_team_id: "b26", home_score: 5, away_score: 5, is_final: false }),
    ];
    const rows = [...lineups, { team_id: "a26", week: 3, is_starter: true, points: 40 }];
    expect(checkStarterSumsMatchScores(seasons, teams, live, rows)).toEqual([]);
  });

  it("ignores bench points", () => {
    const benchHeavy = [...lineups, { team_id: "a26", week: 1, is_starter: false, points: 99 }];
    expect(checkStarterSumsMatchScores(seasons, teams, matchups, benchHeavy)).toEqual([]);
  });
});

describe("transaction count", () => {
  it("fires when the count drops below the most ever seen (F-02)", () => {
    expect(checkTransactionCountNotDropped(2026, 9, 140)).toEqual([
      {
        rule: "transactions_dropped",
        message: "2026: 9 transactions now, but 140 were recorded by an earlier sync",
      },
    ]);
  });

  it("passes when the count holds or grows, or there is no baseline yet", () => {
    expect(checkTransactionCountNotDropped(2026, 140, 140)).toEqual([]);
    expect(checkTransactionCountNotDropped(2026, 150, 140)).toEqual([]);
    expect(checkTransactionCountNotDropped(2026, 0, null)).toEqual([]);
  });

  it("parses the P1 sync_runs.message JSON contract", () => {
    const msg = JSON.stringify({
      season: 2026,
      week: 13,
      steps: [
        { step: "matchups", ok: true, count: 15 },
        { step: "transactions", ok: true, count: 9 },
      ],
    });
    expect(transactionCountFromSyncMessage(msg)).toEqual({ season: 2026, count: 9 });
  });

  it("ignores plain-text messages, failed steps and malformed JSON", () => {
    expect(transactionCountFromSyncMessage("Ingested 10 teams and 15 matchups")).toBeNull();
    expect(transactionCountFromSyncMessage(null)).toBeNull();
    expect(
      transactionCountFromSyncMessage(
        JSON.stringify({ season: 2026, steps: [{ step: "transactions", ok: false, count: 0 }] }),
      ),
    ).toBeNull();
    expect(transactionCountFromSyncMessage(JSON.stringify([1, 2]))).toBeNull();
  });

  it("keeps the highest count per season", () => {
    const msg = (season: number, count: number) =>
      JSON.stringify({ season, week: 1, steps: [{ step: "transactions", ok: true, count }] });
    const max = maxTransactionCounts([msg(2026, 9), msg(2026, 140), "plain", msg(2025, 3), msg(2026, 12)]);
    expect([...max]).toEqual([
      [2026, 140],
      [2025, 3],
    ]);
  });
});

describe("checkLockedSeasonChampionship", () => {
  it("fires when a locked season has no championship game", () => {
    const bad = matchups.filter((x) => x.id !== "c1");
    expect(checkLockedSeasonChampionship(seasons, bad)).toEqual([
      { rule: "championship_count", message: "2025 is locked but has 0 championship games, expected 1" },
    ]);
  });

  it("fires when a locked season has two (semifinals flagged, F-07)", () => {
    const bad = [...matchups, m({ id: "c2", season_id: "s25", week: 16, is_playoff: true, is_championship: true })];
    expect(checkLockedSeasonChampionship(seasons, bad)[0].message).toContain("has 2 championship games");
  });

  it("does not check the unlocked season", () => {
    const flagged = [...matchups, m({ id: "s1", season_id: "s26", week: 16, is_playoff: true, is_championship: true })];
    expect(checkLockedSeasonChampionship(seasons, flagged)).toEqual([]);
  });
});

describe("checkFranchiseGuids", () => {
  it("fires when an active franchise has no ESPN owner GUID", () => {
    const bad = franchises.map((f) => (f.id === "fc" ? { ...f, espn_owner_ids: [] } : f));
    expect(checkFranchiseGuids(seasons, teams, bad)).toEqual([
      { rule: "franchise_guid", message: "C has a team in an unlocked season but no ESPN owner GUID" },
    ]);
  });

  it("ignores a franchise that only played in locked seasons", () => {
    const retired: FranchiseRow = { id: "fz", display_name: "Z", espn_owner_ids: [] };
    const withRetired = [...teams, { id: "z25", season_id: "s25", franchise_id: "fz", name: "Zed" }];
    expect(checkFranchiseGuids(seasons, withRetired, [...franchises, retired])).toEqual([]);
  });

  it("flags a shared GUID even when both franchises have the same name", () => {
    const twins: FranchiseRow[] = [
      ...franchises,
      { id: "fa2", display_name: "A", espn_owner_ids: ["{guid-a}"] },
    ];
    expect(checkFranchiseGuids(seasons, teams, twins)[0].message).toContain("belongs to both A and A");
  });

  it("does not flag a GUID listed twice on the same franchise", () => {
    const dup = franchises.map((f) => (f.id === "fa" ? { ...f, espn_owner_ids: ["{guid-a}", "{guid-a}"] } : f));
    expect(checkFranchiseGuids(seasons, teams, dup)).toEqual([]);
  });

  it("fires when one GUID belongs to two franchises", () => {
    const bad = franchises.map((f) => (f.id === "fd" ? { ...f, espn_owner_ids: ["{guid-a}"] } : f));
    expect(checkFranchiseGuids(seasons, teams, bad)[0].message).toContain("belongs to both A and D");
  });

  it("fires when a team points at a missing franchise", () => {
    const bad = [...teams, { id: "z26", season_id: "s26", franchise_id: "gone", name: "Ghost" }];
    expect(checkFranchiseGuids(seasons, bad, franchises)).toEqual([
      { rule: "franchise_guid", message: '"Ghost" (team z26) points at a missing franchise' },
    ]);
  });
});
