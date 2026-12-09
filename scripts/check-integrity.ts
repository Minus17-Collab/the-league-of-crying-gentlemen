/**
 * Post-sync data-integrity check (plan P7, finding F-21).
 *
 * Read-only: it only SELECTs. Loads seasons, teams, franchises, matchups,
 * lineup entries, transactions and sync_runs from Supabase, runs the pure
 * rules in src/lib/integrity/checks.ts, prints every violation and exits 1
 * if there are any, so the workflow fails and the Discord failure notice
 * fires.
 *
 *   node --env-file=.env.local scripts/check-integrity.ts
 *   node --env-file=.env.local scripts/check-integrity.ts --report   # never exits 1
 *
 * Runs on Node's built-in TypeScript support (Node >= 22.18), no tsx.
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY:
 * transactions and sync_runs are not public-read under RLS.
 *
 * Not wired into sync.yml yet: P1 is changing that file. Until P3 fills
 * 2026 lineup points, the lineup_points_null rule reports every final 2026
 * week by design.
 */

import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types.ts";
import { fetchAllRows } from "../src/lib/data/fetchAllRows.ts";
import {
  checkFinalMatchupsHaveScores,
  checkFranchiseGuids,
  checkLineupPointsFilled,
  checkLockedSeasonChampionship,
  checkRegularSeasonMatchupCounts,
  checkStarterSumsMatchScores,
  checkTransactionCountNotDropped,
  maxTransactionCounts,
  type Violation,
} from "../src/lib/integrity/checks.ts";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value == null || value === "") {
    throw new Error(`${name} is not set (an empty Actions variable expands to "")`);
  }
  return value;
}

async function main(): Promise<number> {
  const reportOnly = process.argv.includes("--report");
  const supabase = createClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  );

  const [seasons, teams, franchises, matchups, lineups, transactions, syncRuns] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase.from("seasons").select("id, year, is_locked, regular_weeks").order("id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase.from("teams").select("id, season_id, franchise_id, name").order("id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase.from("franchises").select("id, display_name, espn_owner_ids").order("id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("matchups")
        .select(
          "id, season_id, week, home_team_id, away_team_id, home_score, away_score, is_playoff, is_championship, is_final",
        )
        .order("id")
        .range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase.from("lineup_entries").select("team_id, week, is_starter, points").order("id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase.from("transactions").select("id, season_id").order("id").range(from, to),
    ),
    fetchAllRows((from, to) =>
      supabase
        .from("sync_runs")
        .select("message")
        .eq("status", "success")
        .order("id")
        .range(from, to),
    ),
  ]);

  const violations: Violation[] = [
    ...checkRegularSeasonMatchupCounts(seasons, teams, matchups),
    ...checkFinalMatchupsHaveScores(seasons, matchups),
    ...checkLineupPointsFilled(seasons, teams, matchups, lineups),
    ...checkStarterSumsMatchScores(seasons, teams, matchups, lineups),
    ...checkLockedSeasonChampionship(seasons, matchups),
    ...checkFranchiseGuids(seasons, teams, franchises),
  ];

  const maxSeen = maxTransactionCounts(syncRuns.map((r) => r.message));
  const txBySeason = new Map<string, number>();
  for (const t of transactions) txBySeason.set(t.season_id, (txBySeason.get(t.season_id) ?? 0) + 1);
  for (const s of seasons) {
    violations.push(
      ...checkTransactionCountNotDropped(s.year, txBySeason.get(s.id) ?? 0, maxSeen.get(s.year) ?? null),
    );
  }
  if (maxSeen.size === 0) {
    console.log("note: no sync_runs message uses the P1 JSON contract yet, so the transaction-count rule has no baseline.");
  }

  console.log(
    `Checked ${seasons.length} seasons, ${teams.length} teams, ${matchups.length} matchups, ` +
      `${lineups.length} lineup rows, ${transactions.length} transactions.`,
  );
  if (violations.length === 0) {
    console.log("Integrity check passed.");
    return 0;
  }

  const byRule = new Map<string, Violation[]>();
  for (const v of violations) byRule.set(v.rule, [...(byRule.get(v.rule) ?? []), v]);
  for (const [rule, list] of byRule) {
    console.error(`\n${rule}: ${list.length} violation(s)`);
    for (const v of list.slice(0, 25)) console.error(`  - ${v.message}`);
    if (list.length > 25) console.error(`  ... and ${list.length - 25} more`);
  }
  console.error(`\nIntegrity check found ${violations.length} violation(s).`);
  return reportOnly ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    // A config or network problem: print the message, not a stack trace.
    console.error(`check-integrity failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
