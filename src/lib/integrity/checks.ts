/**
 * Data-integrity rules run after every ESPN sync (plan P7, finding F-21).
 *
 * Every rule is a pure function over plain rows, so each one is unit-tested
 * against a bad fixture. `scripts/check-integrity.ts` loads the rows from
 * Supabase and fails the job when any rule returns a violation.
 *
 * Nothing here computes fantasy points: the starter-sum rule only compares
 * two values that are already stored (AGENTS.md "Scoring is data").
 */

export interface SeasonRow {
  id: string;
  year: number;
  is_locked: boolean;
  regular_weeks: number;
}

export interface TeamRow {
  id: string;
  season_id: string;
  franchise_id: string;
  /** That season's team name, used only to make messages readable. */
  name: string;
}

export interface FranchiseRow {
  id: string;
  display_name: string;
  espn_owner_ids: string[];
}

export interface MatchupRow {
  id: string;
  season_id: string;
  week: number;
  home_team_id: string;
  away_team_id: string;
  home_score: number | null;
  away_score: number | null;
  is_playoff: boolean;
  is_championship: boolean;
  is_final: boolean;
}

export interface LineupRow {
  team_id: string;
  week: number;
  is_starter: boolean;
  points: number | null;
}

export interface Violation {
  rule: string;
  message: string;
}

/** Scores are numeric(8,2); allow for rounding in sums of 2-decimal values. */
export const SCORE_TOLERANCE = 0.01;

/** A (season, week) is "final" when it has matchups and every one is final.
 * In-progress weeks are skipped by every rule that reads scores. */
export function finalWeeks(matchups: readonly MatchupRow[]): Set<string> {
  const allFinal = new Map<string, boolean>();
  for (const m of matchups) {
    const key = weekKey(m.season_id, m.week);
    allFinal.set(key, (allFinal.get(key) ?? true) && m.is_final);
  }
  return new Set([...allFinal].filter(([, ok]) => ok).map(([key]) => key));
}

export function weekKey(seasonId: string, week: number): string {
  return `${seasonId}:${week}`;
}

function teamLabel(teams: readonly TeamRow[]): (teamId: string) => string {
  const byId = new Map(teams.map((t) => [t.id, t.name]));
  return (teamId) => {
    const name = byId.get(teamId);
    return name ? `"${name}" (team ${teamId})` : `team ${teamId}`;
  };
}

function seasonYear(seasons: readonly SeasonRow[]): (seasonId: string) => string {
  const byId = new Map(seasons.map((s) => [s.id, s.year]));
  return (seasonId) => String(byId.get(seasonId) ?? seasonId);
}

/** Rule 1: every regular-season week has exactly teams / 2 matchups, and no
 * week is missing between week 1 and the latest week synced so far (capped at
 * the season's regular_weeks). Playoff weeks are excluded (byes and
 * consolation brackets vary).
 *
 * Limitation: a gap at the newest weeks just looks like a shorter season.
 * Catching that needs the week from the latest successful sync_runs message
 * (P1 JSON contract) and is left for when P1 lands. */
export function checkRegularSeasonMatchupCounts(
  seasons: readonly SeasonRow[],
  teams: readonly TeamRow[],
  matchups: readonly MatchupRow[],
): Violation[] {
  const yearOf = seasonYear(seasons);
  const teamCount = new Map<string, number>();
  for (const t of teams) teamCount.set(t.season_id, (teamCount.get(t.season_id) ?? 0) + 1);

  const perWeek = new Map<string, { seasonId: string; week: number; count: number }>();
  for (const m of matchups) {
    if (m.is_playoff) continue;
    const key = weekKey(m.season_id, m.week);
    const entry = perWeek.get(key) ?? { seasonId: m.season_id, week: m.week, count: 0 };
    entry.count += 1;
    perWeek.set(key, entry);
  }

  const out: Violation[] = [];
  const latestWeek = new Map<string, number>();
  for (const { seasonId, week } of perWeek.values()) {
    latestWeek.set(seasonId, Math.max(latestWeek.get(seasonId) ?? 0, week));
  }
  for (const s of seasons) {
    const last = Math.min(latestWeek.get(s.id) ?? 0, s.regular_weeks);
    for (let week = 1; week <= last; week += 1) {
      if (!perWeek.has(weekKey(s.id, week))) {
        out.push({
          rule: "matchup_count",
          message: `${s.year} week ${week}: no regular-season matchups, but later weeks have them`,
        });
      }
    }
  }
  for (const { seasonId, week, count } of perWeek.values()) {
    const expected = (teamCount.get(seasonId) ?? 0) / 2;
    if (count !== expected) {
      out.push({
        rule: "matchup_count",
        message: `${yearOf(seasonId)} week ${week}: ${count} regular-season matchups, expected ${expected}`,
      });
    }
  }
  return out;
}

/** Rule 2: every final matchup has both scores. */
export function checkFinalMatchupsHaveScores(
  seasons: readonly SeasonRow[],
  matchups: readonly MatchupRow[],
): Violation[] {
  const yearOf = seasonYear(seasons);
  return matchups
    .filter((m) => m.is_final && (m.home_score == null || m.away_score == null))
    .map((m) => ({
      rule: "final_matchup_scores",
      message: `${yearOf(m.season_id)} week ${m.week}: final matchup ${m.id} is missing a score`,
    }));
}

/** Rule 3: in a final week, every team in a matchup has lineup rows, and no
 * lineup row (starter, bench or IR) has null points. Bench and IR rows count
 * because draft grades sum every row. */
export function checkLineupPointsFilled(
  seasons: readonly SeasonRow[],
  teams: readonly TeamRow[],
  matchups: readonly MatchupRow[],
  lineups: readonly LineupRow[],
): Violation[] {
  const yearOf = seasonYear(seasons);
  const seasonOfTeam = new Map(teams.map((t) => [t.id, t.season_id]));
  const done = finalWeeks(matchups);
  const missing = new Map<string, { seasonId: string; week: number; count: number }>();
  for (const l of lineups) {
    if (l.points != null) continue;
    const seasonId = seasonOfTeam.get(l.team_id);
    if (seasonId == null) continue;
    const key = weekKey(seasonId, l.week);
    if (!done.has(key)) continue;
    const entry = missing.get(key) ?? { seasonId, week: l.week, count: 0 };
    entry.count += 1;
    missing.set(key, entry);
  }
  const out: Violation[] = [...missing.values()].map(({ seasonId, week, count }) => ({
    rule: "lineup_points_null",
    message: `${yearOf(seasonId)} week ${week}: ${count} lineup rows have no points`,
  }));

  // A failed roster sync for one team leaves it with no rows at all, which
  // the null-points check above can't see.
  const hasRows = new Set(lineups.map((l) => `${l.team_id}:${l.week}`));
  const labelOf = teamLabel(teams);
  for (const m of matchups) {
    if (!done.has(weekKey(m.season_id, m.week))) continue;
    for (const teamId of [m.home_team_id, m.away_team_id]) {
      if (!hasRows.has(`${teamId}:${m.week}`)) {
        out.push({
          rule: "lineup_missing",
          message: `${yearOf(m.season_id)} week ${m.week}: ${labelOf(teamId)} has no lineup rows`,
        });
      }
    }
  }
  return out;
}

/** Rule 4: in a final week, each team's starter points add up to its
 * matchup score. Only checked when every starter has points (rule 3 reports
 * the missing ones).
 *
 * Assumes a matchup lasts one NFL week: `matchups.week` is ESPN's
 * matchupPeriodId and `lineup_entries.week` is the scoring period. They
 * match because playoffMatchupPeriodLength is 1 in every season so far
 * (2023-2026). A two-week playoff round would need the lineup weeks summed. */
export function checkStarterSumsMatchScores(
  seasons: readonly SeasonRow[],
  teams: readonly TeamRow[],
  matchups: readonly MatchupRow[],
  lineups: readonly LineupRow[],
): Violation[] {
  const yearOf = seasonYear(seasons);
  const seasonOfTeam = new Map(teams.map((t) => [t.id, t.season_id]));
  const labelOf = teamLabel(teams);

  const starterSum = new Map<string, { sum: number; hasNull: boolean; rows: number }>();
  for (const l of lineups) {
    if (!l.is_starter) continue;
    const key = `${l.team_id}:${l.week}`;
    const entry = starterSum.get(key) ?? { sum: 0, hasNull: false, rows: 0 };
    entry.rows += 1;
    if (l.points == null) entry.hasNull = true;
    else entry.sum += l.points;
    starterSum.set(key, entry);
  }

  const out: Violation[] = [];
  for (const m of matchups) {
    if (!m.is_final) continue;
    const sides: [string, number | null][] = [
      [m.home_team_id, m.home_score],
      [m.away_team_id, m.away_score],
    ];
    for (const [teamId, score] of sides) {
      if (score == null) continue;
      const entry = starterSum.get(`${teamId}:${m.week}`);
      if (entry == null || entry.rows === 0 || entry.hasNull) continue;
      // Compare in whole cents so float error (25.01 - 25 = 0.0100000001)
      // doesn't trip the tolerance.
      const diffCents = Math.abs(Math.round(entry.sum * 100) - Math.round(score * 100));
      if (diffCents > Math.round(SCORE_TOLERANCE * 100)) {
        const seasonId = seasonOfTeam.get(teamId) ?? m.season_id;
        out.push({
          rule: "starter_sum",
          message: `${yearOf(seasonId)} week ${m.week}: ${labelOf(teamId)} starters sum to ${entry.sum.toFixed(2)} but the matchup score is ${score.toFixed(2)}`,
        });
      }
    }
  }
  return out;
}

/** Rule 5: a season's transaction count never drops below the most ever
 * seen for it (F-02: the sync used to wipe history). */
export function checkTransactionCountNotDropped(
  year: number,
  currentCount: number,
  maxPreviouslySeen: number | null,
): Violation[] {
  if (maxPreviouslySeen == null || currentCount >= maxPreviouslySeen) return [];
  return [
    {
      rule: "transactions_dropped",
      message: `${year}: ${currentCount} transactions now, but ${maxPreviouslySeen} were recorded by an earlier sync`,
    },
  ];
}

/** Read the transactions count from one `sync_runs.message`, using the JSON
 * contract from plan P1:
 * `{"season":2026,"week":13,"steps":[{"step":"transactions","ok":true,"count":9}]}`.
 * Messages from before that contract (plain text) return null. */
export function transactionCountFromSyncMessage(
  message: string | null,
): { season: number; count: number } | null {
  if (message == null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.season !== "number" || !Array.isArray(parsed.steps)) {
    return null;
  }
  for (const step of parsed.steps) {
    if (
      isRecord(step) &&
      step.step === "transactions" &&
      step.ok === true &&
      typeof step.count === "number"
    ) {
      return { season: parsed.season, count: step.count };
    }
  }
  return null;
}

/** Highest transactions count per season across sync_runs messages. */
export function maxTransactionCounts(messages: readonly (string | null)[]): Map<number, number> {
  const max = new Map<number, number>();
  for (const message of messages) {
    const parsed = transactionCountFromSyncMessage(message);
    if (parsed == null) continue;
    max.set(parsed.season, Math.max(max.get(parsed.season) ?? 0, parsed.count));
  }
  return max;
}

/** Rule 6: every locked season has exactly one championship game. */
export function checkLockedSeasonChampionship(
  seasons: readonly SeasonRow[],
  matchups: readonly MatchupRow[],
): Violation[] {
  const count = new Map<string, number>();
  for (const m of matchups) {
    if (m.is_championship) count.set(m.season_id, (count.get(m.season_id) ?? 0) + 1);
  }
  return seasons
    .filter((s) => s.is_locked && (count.get(s.id) ?? 0) !== 1)
    .map((s) => ({
      rule: "championship_count",
      message: `${s.year} is locked but has ${count.get(s.id) ?? 0} championship games, expected 1`,
    }));
}

/** Rule 7: every franchise with a team in an unlocked season carries at
 * least one ESPN owner GUID, and no GUID belongs to two franchises. Without
 * this the sync can't map ESPN teams to franchises. */
export function checkFranchiseGuids(
  seasons: readonly SeasonRow[],
  teams: readonly TeamRow[],
  franchises: readonly FranchiseRow[],
): Violation[] {
  const unlocked = new Set(seasons.filter((s) => !s.is_locked).map((s) => s.id));
  const activeFranchiseIds = new Set(
    teams.filter((t) => unlocked.has(t.season_id)).map((t) => t.franchise_id),
  );
  const out: Violation[] = [];
  const ownerOf = new Map<string, FranchiseRow>();
  for (const f of franchises) {
    if (activeFranchiseIds.has(f.id) && f.espn_owner_ids.length === 0) {
      out.push({
        rule: "franchise_guid",
        message: `${f.display_name} has a team in an unlocked season but no ESPN owner GUID`,
      });
    }
    for (const guid of f.espn_owner_ids) {
      const other = ownerOf.get(guid);
      if (other != null && other.id !== f.id) {
        out.push({
          rule: "franchise_guid",
          message: `ESPN owner GUID ${guid} belongs to both ${other.display_name} and ${f.display_name}`,
        });
      }
      ownerOf.set(guid, f);
    }
  }
  const franchiseIds = new Set(franchises.map((f) => f.id));
  for (const t of teams) {
    if (!franchiseIds.has(t.franchise_id)) {
      out.push({ rule: "franchise_guid", message: `"${t.name}" (team ${t.id}) points at a missing franchise` });
    }
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
