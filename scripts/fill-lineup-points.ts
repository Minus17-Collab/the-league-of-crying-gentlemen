/**
 * Fill lineup_entries.points (plan P3, finding F-03).
 *
 * Every lineup row — starters, bench and IR, because draft grades sum
 * all rows — gets points = computePoints(statLines, scoringRules) from
 * the one scoring engine. ESPN's appliedTotal is a cross-check only
 * (owner Option A): rows differing by more than 0.005 are recorded to
 * data_gaps.
 *
 *   node --env-file=.env.local scripts/fill-lineup-points.ts --write
 *       Fill the unlocked season's final weeks (every matchup final).
 *   node --env-file=.env.local scripts/fill-lineup-points.ts --write --year 2026 --weeks 1-13
 *       Fill a specific season/weeks (locked seasons are refused).
 *   Without --write the script never writes; with no mode flag it exits.
 *   node --env-file=.env.local scripts/fill-lineup-points.ts --out plan.json
 *       Planning mode: write {rows, starterSums, zeroStatStarters,
 *       espnMismatches, unknownPositions} to the file, no DB writes.
 *   --dry-run: same compute, JSON to stdout instead of a file.
 *
 * STOP conditions (write mode exits 1 before any write; planning modes
 * exit 1 after the JSON so the report still exists):
 *   - a starter sum differs from the matchup score by more than 0.01
 *   - a scoring_rules stat_key isn't produced by the ESPN stat map
 *   - a lineup player has UNKNOWN/missing position
 *
 * A starter in a final week with no stat lines is NOT a stop (owner
 * decision 2026-12-10): it scores 0 and is listed in the log/report.
 *
 * Runs on Node's built-in TypeScript support (Node >= 22.18), no tsx.
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY;
 * ESPN_S2/ESPN_SWID are only needed for the live boxscore cross-check.
 */

import { createClient } from "@supabase/supabase-js";
import { writeFile } from "node:fs/promises";
import type { Database } from "../src/lib/supabase/database.types.ts";
import { fetchAllRows } from "../src/lib/data/fetchAllRows.ts";
import { finalWeeks } from "../src/lib/integrity/checks.ts";
import { dryRunFetch, pickSyncSeason } from "./lib/sync-helpers.mjs";
import {
  runLineupPointsFill,
  starterSumMismatch,
  type LineupPointsComputation,
} from "./lib/lineup-points.ts";

const BASE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";
const LEAGUE_ID = process.env.ESPN_LEAGUE_ID ?? "771894515";
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value === "") {
    throw new Error(
      `${name} is not set (an empty Actions variable expands to "")`,
    );
  }
  return value;
}

function parseWeeksArg(argv: string[]): number[] | null {
  const index = argv.indexOf("--weeks");
  if (index < 0) return null;
  const raw = argv[index + 1];
  if (raw == null || raw.startsWith("--")) {
    throw new Error(
      "--weeks requires a value like 1-13 or 1,2,5",
    );
  }
  if (raw.includes("-")) {
    const [a, b] = raw.split("-", 2).map(Number);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a) {
      throw new Error(`Bad --weeks range ${raw}`);
    }
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }
  const weeks = raw.split(",").map(Number);
  if (weeks.some((w) => !Number.isInteger(w) || w < 1)) {
    throw new Error(`Bad --weeks list ${raw}`);
  }
  return [...new Set(weeks)].sort((x, y) => x - y);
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

async function espnBoxscore(year: number, week: number): Promise<unknown> {
  const headers: Record<string, string> = {};
  const swid = process.env.ESPN_SWID;
  const s2 = process.env.ESPN_S2;
  if (swid && s2) headers.Cookie = `SWID=${swid}; espn_s2=${s2}`;

  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await fetch(
      `${BASE_URL}/seasons/${year}/segments/0/leagues/${LEAGUE_ID}?scoringPeriodId=${week}&view=mBoxscore`,
      { headers },
    ).catch((err: unknown) => {
      lastErr = err instanceof Error ? err : new Error(String(err));
      return null;
    });
    if (res != null && res.ok) return res.json();
    if (res != null && !RETRYABLE_STATUSES.has(res.status)) {
      throw new Error(
        `ESPN fetch failed: ${res.status} ${res.statusText}`,
      );
    }
    if (res != null) {
      lastErr = new Error(
        `ESPN fetch failed: ${res.status} ${res.statusText}`,
      );
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw lastErr ?? new Error("ESPN fetch failed");
}

function stopConditions(
  computation: LineupPointsComputation,
): { count: number; lines: string[] } {
  const lines: string[] = [];
  const badSums = computation.starterSums.filter((s) =>
    starterSumMismatch(s.ours, s.matchup_score),
  );
  for (const s of badSums) {
    lines.push(
      `starter sum week ${s.week} team ${s.team_espn_id ?? s.team_id}: ours ${s.ours} vs matchup ${s.matchup_score}`,
    );
  }
  for (const p of computation.unknownPositions) {
    lines.push(
      `UNKNOWN/missing position: ${p.player_name ?? p.player_id}`,
    );
  }
  return { count: lines.length, lines };
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const outFile = parseFlagValue(argv, "--out");
  const yearArg = parseFlagValue(argv, "--year");
  const weeksArg = parseWeeksArg(argv);
  const dryRun = argv.includes("--dry-run");
  const writeFlag = argv.includes("--write");
  // Writing is opt-in: any run without --write (a typo, --help, no flags)
  // only computes. --write cannot be combined with a planning flag.
  if (writeFlag && (outFile != null || dryRun)) {
    throw new Error("--write cannot be combined with --out or --dry-run.");
  }
  if (!writeFlag && outFile == null && !dryRun) {
    throw new Error(
      "Nothing to do: pass --out <file> or --dry-run to plan, or --write to update lineup_entries.points.",
    );
  }
  const noWrite = !writeFlag;

  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const supabase = createClient<Database>(
    supabaseUrl,
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    noWrite
      ? { global: { fetch: dryRunFetch(supabaseUrl, fetch) } }
      : undefined,
  );

  // Season comes from data: --year picks its row, otherwise the single
  // unlocked season (pickSyncSeason refuses zero or multiple).
  const { data: seasons, error: seasonErr } = await supabase
    .from("seasons")
    .select("id, year, is_locked")
    .order("id");
  if (seasonErr) throw seasonErr;
  let season;
  if (yearArg != null) {
    const year = Number(yearArg);
    const found = (seasons ?? []).filter((s) => s.year === year);
    if (found.length !== 1) {
      throw new Error(
        `Expected exactly one season with year ${year}, found ${found.length}.`,
      );
    }
    season = found[0];
  } else {
    season = pickSyncSeason(seasons ?? []);
  }

  // Default weeks: the season's final weeks — every matchup of the week
  // final, the same definition the starter-sum and zero-stat checks use.
  // Live weeks aren't filled by this script (the sync refills them).
  let weeks = weeksArg;
  if (weeks == null) {
    const matchupRows = await fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select(
          "id, season_id, week, home_team_id, away_team_id, home_score, away_score, is_playoff, is_championship, is_final",
        )
        .eq("season_id", season.id)
        .order("id")
        .range(from, to),
    );
    weeks = [...finalWeeks(matchupRows)]
      .map((key) => Number(key.slice(key.indexOf(":") + 1)))
      .sort((a, b) => a - b);
  }
  if (weeks.length === 0) {
    console.log(`Season ${season.year}: no final weeks to fill.`);
    return 0;
  }

  console.log(
    `${noWrite ? "[plan] " : ""}Filling lineup points for ${season.year}, weeks ${weeks.join(", ")}.`,
  );

  const result = await runLineupPointsFill({
    supabase,
    season,
    weeks,
    fetchBoxscore: (week) => espnBoxscore(season.year, week),
    write: !noWrite,
  });

  const stops = stopConditions(result);
  const report = {
    season: season.year,
    weeks,
    rows: result.rows,
    starterSums: result.starterSums,
    zeroStatStarters: result.zeroStatStarters,
    espnMismatches: result.espnMismatches,
    unknownPositions: result.unknownPositions,
  };

  if (outFile != null) {
    await writeFile(outFile, JSON.stringify(report, null, 2));
    console.log(`[out] plan written to ${outFile} (${result.rows.length} rows)`);
  } else if (dryRun) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Updated ${result.rowsWritten} lineup_entries rows.`);
    if (result.espnMismatches.length > 0) {
      console.log(
        `Recorded ${result.espnMismatches.length} ESPN appliedTotal mismatch(es) to data_gaps.`,
      );
    }
  }

  // Planning modes list the zero-stat starters here; write mode already
  // logged them inside runLineupPointsFill before the updates.
  if (noWrite && result.zeroStatStarters.length > 0) {
    console.log(
      `\n${result.zeroStatStarters.length} starter(s) with no stat lines in final weeks — scored 0 (not a STOP):`,
    );
    for (const z of result.zeroStatStarters.slice(0, 25)) {
      console.log(
        `  - week ${z.week}: ${z.player_name ?? z.player_id} (team ${z.team_espn_id ?? z.team_id})`,
      );
    }
    if (result.zeroStatStarters.length > 25) {
      console.log(`  ... and ${result.zeroStatStarters.length - 25} more`);
    }
  }

  if (stops.count > 0) {
    console.error(`\nSTOP conditions (${stops.count}) — scoring questions, not data errors:`);
    for (const line of stops.lines.slice(0, 25)) {
      console.error(`  - ${line}`);
    }
    if (stops.lines.length > 25) {
      console.error(`  ... and ${stops.lines.length - 25} more`);
    }
    return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(
      `fill-lineup-points failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  },
);
