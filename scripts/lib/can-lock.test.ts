// @vitest-environment node
//
// Plan P4a unit coverage for the pure lock gates (correction 5) and the
// "Wednesday after the final, US Eastern" due rule (owner decision Q4).
// Dates used below: 2026-12-08 is a Tuesday, 2026-12-09 a Wednesday,
// 2026-12-14 a Monday, 2026-12-16 the following Wednesday.

import { describe, expect, it } from "vitest";
import {
  canLock,
  espnFinalizationAnchor,
  isLockDue,
  type CanLockLineupRow,
  type CanLockMatchup,
} from "./can-lock.ts";

const CHAMP_WEEK = 17;
/** The Wednesday after ESPN's Tuesday 2026-12-08 finalization. */
const WEDNESDAY = new Date("2026-12-09T12:00:00Z");
const TUESDAY = new Date("2026-12-08T12:00:00Z");

function matchup(partial: Partial<CanLockMatchup> = {}): CanLockMatchup {
  return {
    week: CHAMP_WEEK,
    home_team_id: "h",
    away_team_id: "a",
    home_score: 110,
    away_score: 95,
    is_final: true,
    is_championship: false,
    ...partial,
  };
}

function starter(
  teamId: string,
  week: number,
  points: number,
): CanLockLineupRow {
  return { team_id: teamId, week, is_starter: true, points };
}

function bench(
  teamId: string,
  week: number,
  points: number,
): CanLockLineupRow {
  return { team_id: teamId, week, is_starter: false, points };
}

/** A complete, internally-consistent season: one matchup per week for
 * every week 1..champWeek (the coverage gate requires all of them), all
 * final, starter sums equal to every score, exactly one championship
 * game in champWeek. */
function goodData(): { matchups: CanLockMatchup[]; lineupRows: CanLockLineupRow[] } {
  const matchups: CanLockMatchup[] = [];
  const lineupRows: CanLockLineupRow[] = [];
  for (let week = 1; week < CHAMP_WEEK; week++) {
    matchups.push(matchup({ week, home_score: 100, away_score: 90 }));
    lineupRows.push(
      starter("h", week, 60),
      starter("h", week, 40),
      starter("a", week, 90),
    );
  }
  matchups.push(matchup({ week: CHAMP_WEEK, is_championship: true }));
  lineupRows.push(
    starter("h", CHAMP_WEEK, 110),
    starter("a", CHAMP_WEEK, 55),
    starter("a", CHAMP_WEEK, 40),
    bench("h", CHAMP_WEEK, 999), // bench points don't count toward the sum
  );
  return { matchups, lineupRows };
}

describe("canLock", () => {
  it("passes a complete season on the due Wednesday", () => {
    const { matchups, lineupRows } = goodData();
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result).toEqual({ ok: true, reasons: [] });
  });

  it("fails when a week in 1..champWeek has no matchups", () => {
    const { matchups, lineupRows } = goodData();
    const withoutWeek3 = matchups.filter((m) => m.week !== 3);
    const result = canLock({
      matchups: withoutWeek3,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/no matchups in week\(s\) 3/);
  });

  it("fails when any matchup isn't final", () => {
    const { matchups, lineupRows } = goodData();
    matchups[15] = { ...matchups[15], is_final: false };
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/live matchups: 16/);
  });

  it("fails with no championship game, and with two", () => {
    const { matchups, lineupRows } = goodData();
    const none = matchups.map((m) => ({ ...m, is_championship: false }));
    expect(
      canLock({ matchups: none, lineupRows, champWeek: CHAMP_WEEK, now: WEDNESDAY })
        .reasons.join("\n"),
    ).toMatch(/exactly one championship game, found 0/);

    const two = [...matchups, matchup({ week: 16, is_championship: true })];
    expect(
      canLock({ matchups: two, lineupRows, champWeek: CHAMP_WEEK, now: WEDNESDAY })
        .reasons.join("\n"),
    ).toMatch(/exactly one championship game, found 2/);
  });

  it("fails when the championship game is in the wrong week", () => {
    const { matchups, lineupRows } = goodData();
    matchups[CHAMP_WEEK - 1] = { ...matchups[CHAMP_WEEK - 1], week: 16 };
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/week 16, expected week 17/);
  });

  it("fails on a tied or scoreless championship game", () => {
    const { matchups, lineupRows } = goodData();
    const tied = matchups.map((m) =>
      m.is_championship ? { ...m, away_score: m.home_score } : m,
    );
    // Tie also breaks the starter-sum gate for team a; only the tie
    // reason matters here.
    expect(
      canLock({ matchups: tied, lineupRows, champWeek: CHAMP_WEEK, now: WEDNESDAY })
        .reasons.join("\n"),
    ).toMatch(/championship game ended in a tie/);

    const scoreless = matchups.map((m) =>
      m.is_championship ? { ...m, home_score: null } : m,
    );
    expect(
      canLock({ matchups: scoreless, lineupRows, champWeek: CHAMP_WEEK, now: WEDNESDAY })
        .reasons.join("\n"),
    ).toMatch(/missing a score/);
  });

  it("fails when a final matchup has a null score or a null team", () => {
    const { matchups, lineupRows } = goodData();
    const nullScore = matchups.map((m) =>
      m.week === 5 ? { ...m, home_score: null } : m,
    );
    const scoreResult = canLock({
      matchups: nullScore,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(scoreResult.ok).toBe(false);
    expect(scoreResult.reasons.join("\n")).toMatch(/null team or score/);
    expect(scoreResult.reasons.join("\n")).toMatch(/week 5 home: null score/);

    const nullTeam = matchups.map((m) =>
      m.week === 6 ? { ...m, away_team_id: null } : m,
    );
    const teamResult = canLock({
      matchups: nullTeam,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(teamResult.ok).toBe(false);
    expect(teamResult.reasons.join("\n")).toMatch(/week 6 away: null team/);

    // A live (non-final) matchup may legitimately have null scores — no
    // missing-side reason for it (it fails on the live-weeks gate only).
    const liveNull = matchups.map((m) =>
      m.week === 7 ? { ...m, is_final: false, home_score: null } : m,
    );
    const liveResult = canLock({
      matchups: liveNull,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(liveResult.reasons.join("\n")).not.toMatch(/null team or score/);
    expect(liveResult.reasons.join("\n")).toMatch(/live matchups: 7/);
  });

  it("fails when a lineup row has null points", () => {
    const { matchups, lineupRows } = goodData();
    lineupRows.push({ team_id: "h", week: 16, is_starter: false, points: null });
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/1 lineup row\(s\) have null points/);
  });

  it("fails when a starter sum differs from the matchup score by more than 0.01", () => {
    const { matchups, lineupRows } = goodData();
    // Team h week 16 now sums to 99.9 vs score 100 — over the 1-cent
    // tolerance starterSumMismatch uses.
    const idx = lineupRows.findIndex(
      (r) => r.team_id === "h" && r.week === 16 && r.is_starter && r.points === 40,
    );
    lineupRows[idx] = starter("h", 16, 39.9);
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: WEDNESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/starter sum/);

    // 0.01 exactly is within tolerance.
    lineupRows[idx] = starter("h", 16, 40 - 0.01);
    expect(
      canLock({ matchups, lineupRows, champWeek: CHAMP_WEEK, now: WEDNESDAY }).ok,
    ).toBe(true);
  });

  it("fails on the Tuesday of the final — the Wednesday after hasn't arrived", () => {
    const { matchups, lineupRows } = goodData();
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: TUESDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.join("\n")).toMatch(/Wednesday after the final/);
  });

  it("skips the due gate entirely when finalizedAt is null (--confirm after lock_pending_at)", () => {
    const { matchups, lineupRows } = goodData();
    const result = canLock({
      matchups,
      lineupRows,
      champWeek: CHAMP_WEEK,
      now: TUESDAY,
      finalizedAt: null,
    });
    expect(result).toEqual({ ok: true, reasons: [] });
  });
});

describe("isLockDue", () => {
  // ESPN finalizes the period on Tuesday 2026-12-08; the Wednesday after
  // is 2026-12-09 (US Eastern).
  const finalizedAt = new Date("2026-12-08T12:00:00Z");

  it("is due on the Wednesday after a Tuesday finalization, not before", () => {
    expect(isLockDue({ finalizedAt, now: new Date("2026-12-09T12:00:00Z") })).toBe(true);
    expect(isLockDue({ finalizedAt, now: new Date("2026-12-08T12:00:00Z") })).toBe(false);
    expect(isLockDue({ finalizedAt, now: new Date("2026-12-07T12:00:00Z") })).toBe(false);
  });

  it("counts US Eastern dates, not UTC dates", () => {
    // 2026-12-10 04:00 UTC is still Wednesday 23:00 EST → due.
    expect(isLockDue({ finalizedAt, now: new Date("2026-12-10T04:00:00Z") })).toBe(true);
    // 2026-12-09 04:00 UTC is still Tuesday 23:00 EST → not due.
    expect(isLockDue({ finalizedAt, now: new Date("2026-12-09T04:00:00Z") })).toBe(false);
  });

  it("waits until the next Wednesday when the final lands after Tuesday", () => {
    const friday = new Date("2026-12-11T12:00:00Z");
    expect(isLockDue({ finalizedAt: friday, now: new Date("2026-12-12T12:00:00Z") })).toBe(false);
    expect(isLockDue({ finalizedAt: friday, now: new Date("2026-12-16T12:00:00Z") })).toBe(true);
  });

  it("stays due on later dates", () => {
    expect(isLockDue({ finalizedAt, now: new Date("2027-01-06T12:00:00Z") })).toBe(true);
  });
});

describe("espnFinalizationAnchor", () => {
  it("returns the most recent Tuesday at-or-before now (US Eastern)", () => {
    expect(espnFinalizationAnchor(new Date("2026-12-09T12:00:00Z")).toISOString()).toBe(
      "2026-12-08T12:00:00.000Z",
    );
    expect(espnFinalizationAnchor(new Date("2026-12-08T12:00:00Z")).toISOString()).toBe(
      "2026-12-08T12:00:00.000Z",
    );
    expect(espnFinalizationAnchor(new Date("2026-12-14T12:00:00Z")).toISOString()).toBe(
      "2026-12-08T12:00:00.000Z",
    );
  });
});
