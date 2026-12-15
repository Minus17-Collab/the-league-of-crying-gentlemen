/**
 * Lock a finished season (plan P4a, owner decision Q4 — automatic
 * detection, owner-approved lock). Plan P4c: a lock also creates the
 * next season — an unlocked `seasons` row must always exist for
 * pickSyncSeason, and without one the sync fails on every scheduled run.
 *
 *   node --env-file=.env.local scripts/lock-season.ts --year 2026
 *       Preview only: prints the canLock gate results and what would
 *       happen. Writes nothing.
 *   node --env-file=.env.local scripts/lock-season.ts --year 2026 --check
 *       Post-sync check (run by sync.yml after each sync): read-only
 *       unless the season is due AND every gate passes; then it sets
 *       seasons.lock_pending_at — only that column — so the sync treats
 *       the season as read-only, and appends LOCK_PENDING=<year> to
 *       $GITHUB_ENV for the workflow's Discord approval step.
 *   node --env-file=.env.local scripts/lock-season.ts --year 2026 --confirm
 *       Owner-approved lock: re-runs the gates, sets seasons.is_locked
 *       — only that column — then runs compute-draft-grades.mjs --year
 *       and compute-records.mjs as child processes, then creates the
 *       year+1 season with the locked season's format settings, roster
 *       slots and scoring rules (no-op if it already exists).
 *   node --env-file=.env.local scripts/lock-season.ts --year 2026 --create-next-only
 *       Re-runs only the create-next-season step — for when --confirm's
 *       lock and graders succeeded but the season copy failed. Requires
 *       the --year season to be locked.
 *
 * Gate semantics live in scripts/lib/can-lock.ts (all matchups final,
 * every week 1..champWeek covered, exactly one championship game in the
 * expected week with a winner, no null team/score on a final matchup,
 * no null lineup points, starter sums equal matchup scores, and the
 * "Wednesday after the final, US Eastern" due rule). --confirm still
 * runs the data gates; the due gate is skipped when lock_pending_at is
 * already set, since --check only ever sets it after the due date
 * passed. An already-locked season is refused outright.
 *
 * Runs on Node's built-in TypeScript support (Node >= 22.18), no tsx.
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */

import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types.ts";
import { fetchAllRows, fetchAllRowsIn } from "../src/lib/data/fetchAllRows.ts";
import { championshipWeek } from "./lib/sync-helpers.mjs";
import { planNextSeason } from "./lib/next-season.ts";
import {
  canLock,
  type CanLockResult,
} from "./lib/can-lock.ts";

type SeasonRow = Database["public"]["Tables"]["seasons"]["Row"];

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value === "") {
    throw new Error(
      `${name} is not set (an empty Actions variable expands to "")`,
    );
  }
  return value;
}

function parseFlagValue(argv: string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  if (index < 0) return null;
  const value = argv[index + 1];
  if (value == null || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

async function loadSeason(
  supabase: SupabaseClient<Database>,
  year: number,
): Promise<SeasonRow> {
  const { data, error } = await supabase
    .from("seasons")
    .select("*")
    .eq("year", year);
  if (error) throw error;
  if ((data ?? []).length !== 1) {
    throw new Error(
      `Expected exactly one season with year ${year}, found ${(data ?? []).length}.`,
    );
  }
  return data[0];
}

export interface LockEvaluation {
  champWeek: number;
  verdict: CanLockResult;
}

/** Load the season's matchups + lineup rows and run the pure gates. */
export async function evaluateSeason(opts: {
  supabase: SupabaseClient<Database>;
  season: SeasonRow;
  now: Date;
  /** Passed through to canLock — see its doc. `null` skips the due gate. */
  finalizedAt?: Date | null;
}): Promise<LockEvaluation> {
  const { supabase, season, now, finalizedAt } = opts;

  const [matchups, teams] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select(
          "week, home_team_id, away_team_id, home_score, away_score, is_final, is_championship",
        )
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("teams")
        .select("id")
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    ),
  ]);
  const teamIds = teams.map((t) => t.id);
  const lineupRows = await fetchAllRowsIn(teamIds, (idChunk, from, to) =>
    supabase
      .from("lineup_entries")
      .select("team_id, week, is_starter, points")
      .in("team_id", idChunk)
      .order("id")
      .range(from, to),
  );

  const champWeek = championshipWeek({
    regularWeeks: season.regular_weeks,
    playoffTeams: season.playoff_teams,
    periodLength: season.playoff_matchup_period_length,
  });

  return {
    champWeek,
    verdict: canLock({
      matchups,
      lineupRows,
      champWeek,
      now,
      finalizedAt,
    }),
  };
}

function printVerdict(
  mode: string,
  season: SeasonRow,
  evaluation: LockEvaluation,
): void {
  console.log(
    `[${mode}] Season ${season.year}: championship week = ${evaluation.champWeek}`,
  );
  if (evaluation.verdict.ok) {
    console.log(`[${mode}] All lock gates pass.`);
  } else {
    console.log(`[${mode}] Lock gates do NOT pass:`);
    for (const reason of evaluation.verdict.reasons) {
      console.log(`  - ${reason}`);
    }
  }
}

/**
 * Preview (no mode flag): the same evaluation --check runs, reported
 * without any write — reads only, never PATCHes or POSTs.
 */
export async function runLockPreview(opts: {
  supabase: SupabaseClient<Database>;
  season: SeasonRow;
  now: Date;
}): Promise<{ evaluation: LockEvaluation }> {
  const { supabase, season, now } = opts;
  const evaluation = await evaluateSeason({ supabase, season, now });
  printVerdict("preview", season, evaluation);
  console.log(
    "[preview] No writes made. --check sets lock_pending_at when due; --confirm locks (owner-approved).",
  );
  return { evaluation };
}

/**
 * --check: evaluate; when every gate passes, set lock_pending_at (only
 * that column) and flag LOCK_PENDING for the workflow. Idempotent: an
 * already-pending season is reported and left alone (no repeat Discord
 * ask). The read-only "would set" path is runLockPreview — this
 * function is only invoked by --check, which always writes when due.
 */
export async function runLockCheck(opts: {
  supabase: SupabaseClient<Database>;
  season: SeasonRow;
  now: Date;
}): Promise<{ evaluation: LockEvaluation; pendingSet: boolean }> {
  const { supabase, season, now } = opts;

  if (season.is_locked) {
    console.log(`[check] Season ${season.year} is already locked — nothing to do.`);
    const evaluation = await evaluateSeason({ supabase, season, now });
    return { evaluation, pendingSet: false };
  }
  if (season.lock_pending_at != null) {
    console.log(
      `[check] Season ${season.year} already has lock_pending_at=${season.lock_pending_at} — awaiting owner --confirm.`,
    );
    const evaluation = await evaluateSeason({ supabase, season, now });
    return { evaluation, pendingSet: false };
  }

  const evaluation = await evaluateSeason({ supabase, season, now });
  printVerdict("check", season, evaluation);
  if (!evaluation.verdict.ok) {
    console.log(
      `[check] Season ${season.year} not pending — no writes made.`,
    );
    return { evaluation, pendingSet: false };
  }

  const pendingAt = now.toISOString();
  const { error } = await supabase
    .from("seasons")
    .update({ lock_pending_at: pendingAt })
    .eq("id", season.id);
  if (error) throw error;
  console.log(
    `[check] Set lock_pending_at=${pendingAt} on season ${season.year} — the season is now read-only for the sync, pending owner --confirm.`,
  );
  return { evaluation, pendingSet: true };
}

/**
 * Create the season after `season` (P4c): insert year + 1 with the
 * source season's format settings, then copy its roster_slots and
 * scoring_rules. An existing year+1 row makes this a no-op so the step
 * is safe to re-run. If a child insert fails the new season row is
 * deleted — it is unlocked, so the seasons trigger allows the delete and
 * the `on delete cascade` FKs remove any child rows that landed — so a
 * failure never leaves half a season.
 */
export async function runCreateNextSeason(opts: {
  supabase: SupabaseClient<Database>;
  /** The season just locked — the source of the copied settings. */
  season: SeasonRow;
}): Promise<{ created: boolean; nextYear: number }> {
  const { supabase, season } = opts;
  const nextYear = season.year + 1;

  const { data: existing, error: existingErr } = await supabase
    .from("seasons")
    .select("id")
    .eq("year", nextYear)
    .limit(1);
  if (existingErr) throw existingErr;
  if ((existing ?? []).length > 0) {
    console.log(
      `[next-season] Season ${nextYear} already exists — nothing to create.`,
    );
    return { created: false, nextYear };
  }

  const [rosterSlots, scoringRules] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("roster_slots")
        .select("*")
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("scoring_rules")
        .select("*")
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    ),
  ]);
  const plan = planNextSeason({ season, rosterSlots, scoringRules });

  const { error: seasonErr } = await supabase
    .from("seasons")
    .insert(plan.season);
  if (seasonErr) throw seasonErr;

  try {
    if (plan.rosterSlots.length > 0) {
      const { error } = await supabase
        .from("roster_slots")
        .insert(plan.rosterSlots);
      if (error) throw error;
    }
    if (plan.scoringRules.length > 0) {
      const { error } = await supabase
        .from("scoring_rules")
        .insert(plan.scoringRules);
      if (error) throw error;
    }
  } catch (err) {
    const { error: deleteErr } = await supabase
      .from("seasons")
      .delete()
      .eq("id", plan.season.id);
    if (deleteErr) {
      console.error(
        `[next-season] ROLLBACK FAILED — season ${nextYear} may be half-created ` +
          `(${plan.season.id}); delete it manually. ${deleteErr.message}`,
      );
    }
    throw err;
  }

  console.log(
    `[next-season] Created season ${nextYear}: ${plan.rosterSlots.length} roster slots and ${plan.scoringRules.length} scoring rules copied from ${season.year}.`,
  );
  return { created: true, nextYear };
}

/**
 * --create-next-only: the create-next-season step on its own, for
 * re-running after a --confirm that locked the season but failed the
 * copy. Refuses an unlocked season — copying an unfinished season's
 * settings would carry in-progress values forward.
 */
export async function runCreateNextOnly(opts: {
  supabase: SupabaseClient<Database>;
  season: SeasonRow;
}): Promise<{ created: boolean; nextYear: number }> {
  const { season } = opts;
  if (!season.is_locked) {
    throw new Error(
      `--create-next-only: season ${season.year} is not locked — refusing to copy an unfinished season.`,
    );
  }
  return runCreateNextSeason(opts);
}

/**
 * --confirm: re-run the gates (the due gate is skipped when
 * lock_pending_at exists — it was only ever set after the due date
 * passed), then set is_locked (only that column), run the post-lock
 * graders, and create the next season.
 */
export async function runLockConfirm(opts: {
  supabase: SupabaseClient<Database>;
  season: SeasonRow;
  now: Date;
  /** Post-lock steps; injected in tests. Default: the real scripts. */
  runPostLock?: (year: number) => void;
  /** Next-season creation; injected in tests. Default: the real insert. */
  createNextSeason?: (season: SeasonRow) => Promise<unknown>;
}): Promise<{ evaluation: LockEvaluation | null; locked: boolean }> {
  const { supabase, season, now } = opts;
  const runPostLock = opts.runPostLock ?? runPostLockScripts;
  const createNextSeason =
    opts.createNextSeason ??
    ((s: SeasonRow) => runCreateNextSeason({ supabase, season: s }));

  if (season.is_locked) {
    throw new Error(
      `Season ${season.year} is already locked — refusing to re-lock.`,
    );
  }

  const evaluation = await evaluateSeason({
    supabase,
    season,
    now,
    // Pending was only ever set once the Wednesday rule passed, so it
    // skips the due gate here; an owner confirming before any pending
    // still gets the full gate set.
    finalizedAt: season.lock_pending_at != null ? null : undefined,
  });
  printVerdict("confirm", season, evaluation);
  if (!evaluation.verdict.ok) {
    console.error(
      `[confirm] Refusing to lock season ${season.year} — gates failed (no writes made).`,
    );
    return { evaluation, locked: false };
  }

  const { error } = await supabase
    .from("seasons")
    .update({ is_locked: true })
    .eq("id", season.id);
  if (error) throw error;
  console.log(`[confirm] Season ${season.year} is now locked.`);

  runPostLock(season.year);

  // P4c: once this season is locked there is no unlocked season for the
  // sync to write to — create year + 1 now. A failure here throws (exit
  // 1) after runCreateNextSeason's own rollback; --create-next-only is
  // the recovery.
  await createNextSeason(season);
  return { evaluation, locked: true };
}

/** The post-lock graders, in plan order: draft grades for the season
 * being locked (Q8 — earlier seasons are curve inputs only), then
 * records. Inherit stdio so CI logs show them verbatim. */
function runPostLockScripts(year: number): void {
  for (const args of [
    ["scripts/compute-draft-grades.mjs", "--year", String(year)],
    ["scripts/compute-records.mjs"],
  ]) {
    console.log(`[confirm] running node ${args.join(" ")}`);
    execFileSync(process.execPath, args, { stdio: "inherit" });
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const yearArg = parseFlagValue(argv, "--year");
  const checkFlag = argv.includes("--check");
  const confirmFlag = argv.includes("--confirm");
  const createNextOnlyFlag = argv.includes("--create-next-only");
  if ([checkFlag, confirmFlag, createNextOnlyFlag].filter(Boolean).length > 1) {
    throw new Error(
      "--check, --confirm and --create-next-only are mutually exclusive.",
    );
  }
  if (yearArg == null) {
    throw new Error("--year Y is required.");
  }
  const year = Number(yearArg);
  if (!Number.isInteger(year)) {
    throw new Error(`Bad --year value ${yearArg}`);
  }

  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const supabase = createClient<Database>(
    supabaseUrl,
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const season = await loadSeason(supabase, year);
  const now = new Date();

  if (confirmFlag) {
    const { locked } = await runLockConfirm({ supabase, season, now });
    return locked ? 0 : 1;
  }

  if (createNextOnlyFlag) {
    await runCreateNextOnly({ supabase, season });
    return 0;
  }

  if (checkFlag) {
    const { pendingSet } = await runLockCheck({
      supabase,
      season,
      now,
    });
    if (pendingSet && process.env.GITHUB_ENV) {
      await appendFile(process.env.GITHUB_ENV, `LOCK_PENDING=${year}\n`);
      console.log(`[check] Wrote LOCK_PENDING=${year} to $GITHUB_ENV.`);
    }
    return 0;
  }

  // No mode flag: preview only.
  await runLockPreview({ supabase, season, now });
  return 0;
}

// Run main only when invoked as a script — the exported functions above
// are imported by tests, which must not trigger it.
const invokedAsScript =
  process.argv[1] != null &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedAsScript) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(
        `lock-season failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    },
  );
}
