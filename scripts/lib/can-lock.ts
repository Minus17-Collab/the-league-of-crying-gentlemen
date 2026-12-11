/**
 * Pure season-lock gates (plan P4a; correction 5 + owner decision Q4).
 *
 * `canLock` says whether a season's data is consistent enough to freeze
 * forever:
 *   - every matchup is final;
 *   - every week 1..champWeek has at least one matchup row;
 *   - exactly one championship game, in `champWeek`, final, and with a
 *     winner (`home_score <> away_score` — there is no winner column);
 *   - no final matchup with a null team or null score;
 *   - no lineup row with null `points` (P3 must have run first);
 *   - for every team-week, the sum of starter `points` equals the
 *     matchup score within 0.01 — the same P3 invariant, reusing
 *     `starterSumMismatch` from ./lineup-points.ts.
 *
 * It also folds in the due-date rule from owner decision Q4: the season
 * may only lock once "the Wednesday after the final" has arrived, US
 * Eastern — the delay that lets ESPN's post-finalization stat
 * corrections land. The schema carries no matchup or period dates
 * (matchups has only `week`, seasons has none, and the ESPN payloads in
 * data/espn-raw/ carry no game dates), so the caller supplies
 * `finalizedAt` — its best estimate of when the last scheduled matchup
 * period went final. ESPN finalizes a period on the Tuesday after its
 * last game, so `espnFinalizationAnchor(now)` (the most recent Tuesday
 * at-or-before `now`, ET) is the default when none is given.
 *
 * Everything here is I/O-free so the whole module is unit-testable.
 */

import { starterSumMismatch } from "./lineup-points.ts";

export interface CanLockMatchup {
  week: number;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number | null;
  away_score: number | null;
  is_final: boolean;
  is_championship: boolean;
}

export interface CanLockLineupRow {
  team_id: string;
  week: number;
  is_starter: boolean;
  points: number | null;
}

export interface CanLockParams {
  /** Every matchup row for the season being locked. */
  matchups: readonly CanLockMatchup[];
  /** Every lineup_entries row for the season's teams. */
  lineupRows: readonly CanLockLineupRow[];
  /** Expected championship week — see championshipWeek in
   *  scripts/lib/sync-helpers.mjs (regular_weeks + playoff rounds). */
  champWeek: number;
  now: Date;
  /**
   * When the last scheduled matchup period went final (best estimate —
   * see header). `undefined` derives it as the most recent Tuesday
   * at-or-before `now` (ESPN's finalization day); `null` skips the
   * Wednesday rule entirely, for callers like --confirm that only run
   * after `lock_pending_at` proved the due date had already passed.
   */
  finalizedAt?: Date | null;
}

export interface CanLockResult {
  ok: boolean;
  reasons: string[];
}

const EASTERN = "America/New_York";
const ET_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: EASTERN,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
});
const ET_WEEKDAY: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

interface EtDate {
  /** YYYY-MM-DD in US Eastern. */
  key: string;
  weekday: number;
}

function etDate(d: Date): EtDate {
  const parts = ET_DATE_FORMAT.formatToParts(d);
  const value = (type: string): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  const weekday = ET_WEEKDAY[value("weekday")];
  if (weekday == null) {
    throw new Error(`Unexpected weekday part ${value("weekday")}`);
  }
  return {
    key: `${value("year")}-${value("month")}-${value("day")}`,
    weekday,
  };
}

/** Add `days` to a YYYY-MM-DD date key, returning a YYYY-MM-DD key. */
function addDays(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The Wednesday the lock becomes due, as a YYYY-MM-DD US Eastern date:
 * the first Wednesday on or after `finalizedAt`'s ET calendar date.
 * ESPN finalizes a matchup period on Tuesday, so the intended case —
 * "the Wednesday after the final" — is simply the next day. A
 * finalization that itself lands on a Wednesday counts that day (the
 * corrections window has already closed); that case is unreachable in
 * practice anyway, since ESPN's real schedule only ever finalizes on
 * Tuesdays.
 */
function lockDueDateEt(finalizedAt: Date): string {
  const f = etDate(finalizedAt);
  return addDays(f.key, (3 - f.weekday + 7) % 7);
}

/**
 * Owner decision Q4: the season is due to lock once the Wednesday after
 * the final (US Eastern) has arrived — i.e. `now`'s ET date is on or
 * after the Wednesday following `finalizedAt`.
 */
export function isLockDue({
  finalizedAt,
  now,
}: {
  finalizedAt: Date;
  now: Date;
}): boolean {
  return etDate(now).key >= lockDueDateEt(finalizedAt);
}

/**
 * ESPN finalizes a matchup period on the Tuesday after its last game,
 * and our schema has no timestamp for when a period went final (see the
 * file header), so the most recent Tuesday at-or-before `now` in US
 * Eastern is the practical anchor for "the final". Its one weakness —
 * a `now` of Monday reaches back to last week's Tuesday and reports due
 * — is masked by canLock's all-matchups-final gate, which can't pass
 * until ESPN has actually finalized the week.
 */
export function espnFinalizationAnchor(now: Date): Date {
  const n = etDate(now);
  const tuesdayKey = addDays(n.key, -((n.weekday - 2 + 7) % 7));
  // Noon UTC lands inside the same ET date; only the date is consumed.
  return new Date(`${tuesdayKey}T12:00:00Z`);
}

/**
 * All the P4a lock gates, pure. Reasons are ordered data gates first,
 * due-date last, so a blocked run reads "data problems, then 'wait
 * until Wednesday'".
 */
export function canLock(params: CanLockParams): CanLockResult {
  const { matchups, lineupRows, champWeek, now, finalizedAt } = params;
  const reasons: string[] = [];

  if (matchups.length === 0) {
    reasons.push("no matchups found for the season");
  }

  // A complete season has at least one matchup in every week up to and
  // including the championship — a missing week means the ingest lost
  // or never wrote a period, and locking would freeze that hole.
  const coveredWeeks = new Set(matchups.map((m) => m.week));
  const missingWeeks: number[] = [];
  for (let week = 1; week <= champWeek; week++) {
    if (!coveredWeeks.has(week)) missingWeeks.push(week);
  }
  if (missingWeeks.length > 0) {
    reasons.push(
      `no matchups in week(s) ${missingWeeks.join(", ")} — expected every week 1..${champWeek}`,
    );
  }

  const liveWeeks = [
    ...new Set(matchups.filter((m) => !m.is_final).map((m) => m.week)),
  ].sort((a, b) => a - b);
  if (liveWeeks.length > 0) {
    reasons.push(
      `${liveWeeks.length} week(s) still have live matchups: ${liveWeeks.join(", ")}`,
    );
  }

  const championshipGames = matchups.filter((m) => m.is_championship);
  if (championshipGames.length !== 1) {
    reasons.push(
      `expected exactly one championship game, found ${championshipGames.length}`,
    );
  } else {
    const champ = championshipGames[0];
    if (champ.week !== champWeek) {
      reasons.push(
        `championship game is in week ${champ.week}, expected week ${champWeek}`,
      );
    }
    if (!champ.is_final) {
      reasons.push("championship game is not final");
    }
    if (champ.home_score == null || champ.away_score == null) {
      reasons.push("championship game is missing a score");
    } else if (champ.home_score === champ.away_score) {
      reasons.push(
        `championship game ended in a tie (${champ.home_score}-${champ.away_score})`,
      );
    }
  }

  const nullPoints = lineupRows.filter((r) => r.points == null);
  if (nullPoints.length > 0) {
    const samples = nullPoints
      .slice(0, 5)
      .map((r) => `week ${r.week} team ${r.team_id}`)
      .join("; ");
    reasons.push(
      `${nullPoints.length} lineup row(s) have null points (run fill-lineup-points first): ${samples}`,
    );
  }

  // Starter sums vs the matchup score, per team-week — the P3
  // invariant. A team-week with no starter rows sums to 0 and mismatches
  // any nonzero score, so missing lineup data is caught here too. A
  // null team id or null score on a *final* matchup is a data hole, not
  // a sum mismatch, so it gets its own reason rather than a skip.
  const starterPoints = new Map<string, number>();
  for (const r of lineupRows) {
    if (!r.is_starter || r.points == null) continue;
    const key = `${r.team_id}|${r.week}`;
    starterPoints.set(key, (starterPoints.get(key) ?? 0) + r.points);
  }
  const missingSides: string[] = [];
  const sumMismatches: string[] = [];
  for (const m of matchups) {
    if (!m.is_final) continue;
    const sides: [string, string | null, number | null][] = [
      ["home", m.home_team_id, m.home_score],
      ["away", m.away_team_id, m.away_score],
    ];
    for (const [side, teamId, score] of sides) {
      if (teamId == null) {
        missingSides.push(`week ${m.week} ${side}: null team`);
      } else if (score == null) {
        missingSides.push(`week ${m.week} ${side}: null score`);
      } else {
        const ours = starterPoints.get(`${teamId}|${m.week}`) ?? 0;
        if (starterSumMismatch(ours, score)) {
          sumMismatches.push(
            `week ${m.week} team ${teamId}: starters ${ours} vs matchup ${score}`,
          );
        }
      }
    }
  }
  if (missingSides.length > 0) {
    const list = missingSides.slice(0, 5).join("; ");
    const more =
      missingSides.length > 5
        ? `; … and ${missingSides.length - 5} more`
        : "";
    reasons.push(
      `${missingSides.length} final-matchup side(s) have a null team or score: ${list}${more}`,
    );
  }
  if (sumMismatches.length > 0) {
    const list = sumMismatches.slice(0, 5).join("; ");
    const more =
      sumMismatches.length > 5
        ? `; … and ${sumMismatches.length - 5} more`
        : "";
    reasons.push(
      `${sumMismatches.length} team-week starter sum(s) differ from the matchup score (>0.01): ${list}${more}`,
    );
  }

  if (finalizedAt !== null) {
    const anchor = finalizedAt ?? espnFinalizationAnchor(now);
    if (!isLockDue({ finalizedAt: anchor, now })) {
      reasons.push(
        `not yet due: the Wednesday after the final has not arrived (US Eastern; due ${lockDueDateEt(anchor)})`,
      );
    }
  }

  return { ok: reasons.length === 0, reasons };
}
