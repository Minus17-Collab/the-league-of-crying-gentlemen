/**
 * Accolade counts per manager (titles, finals, playoff trips, Top Dog
 * weeks, Crying Towels, Toilet Bowls), gathered at build time from the
 * stored standings, brackets and game scores. Unlike Records, these
 * include the 2023 founding season: a title is a title, and a week's top
 * or bottom scorer is judged against that same week's field.
 */
import { createClient } from "@/lib/supabase/public";
import { getPlayoffBracket, getStandings } from "./league";
import { loadTeamWeekResults } from "./records";
import {
  ACCOLADES,
  countAccolades,
  emptyCounts,
  weeklyExtremes,
  type AccoladeCounts,
  type AccoladeDefinition,
  type SeasonOutcome,
} from "@/lib/accolades";

export interface AccoladeStanding {
  franchiseId: string;
  managerName: string;
  count: number;
  rank: number;
}

export interface AccoladeBoard {
  definition: AccoladeDefinition;
  rows: AccoladeStanding[];
}

export interface AccoladesResult {
  /** Seasons counted for season honors (finished seasons only). */
  seasons: number[];
  byFranchise: Map<string, AccoladeCounts>;
  boards: AccoladeBoard[];
}

let cached: Promise<AccoladesResult> | null = null;

/** Memoized per build: the Hall of Fame and every manager page share it. */
export function getAccolades(): Promise<AccoladesResult> {
  cached ??= loadAccolades();
  return cached;
}

async function loadAccolades(): Promise<AccoladesResult> {
  const supabase = createClient();
  const [{ data: seasons, error }, { data: franchises, error: fErr }] = await Promise.all([
    supabase.from("seasons").select("id, year, is_locked"),
    supabase.from("franchises").select("id, display_name"),
  ]);
  if (error) throw error;
  if (fErr) throw fErr;
  const names = new Map((franchises ?? []).map((f) => [f.id, f.display_name]));
  const all = seasons ?? [];
  const finished = all.filter((s) => s.is_locked).sort((a, b) => a.year - b.year);

  const outcomes: SeasonOutcome[] = await Promise.all(
    finished.map(async (s) => {
      const [standings, bracket] = await Promise.all([getStandings(s.year), getPlayoffBracket(s.year)]);
      const ranks = standings.map((t) => t.finalRank).filter((r): r is number => r != null);
      const worst = ranks.length > 0 ? Math.max(...ranks) : null;
      const title = bracket.winners.find((m) => m.isChampionship);
      const ids = (m: (typeof bracket.winners)[number]) =>
        [m.home?.franchiseId, m.away?.franchiseId].filter((id): id is string => !!id);
      return {
        year: s.year,
        championId: standings.find((t) => t.finalRank === 1)?.franchiseId ?? null,
        finalistIds: title ? ids(title) : [],
        playoffIds: bracket.winners.flatMap(ids),
        lastPlaceIds: worst == null ? [] : standings.filter((t) => t.finalRank === worst).map((t) => t.franchiseId),
      };
    }),
  );

  const games = await loadTeamWeekResults(all);
  const byFranchise = countAccolades(outcomes, weeklyExtremes(games));

  const boards = ACCOLADES.map((definition) => {
    const sorted = [...byFranchise.entries()]
      .map(([franchiseId, c]) => ({ franchiseId, managerName: names.get(franchiseId) ?? "Unknown", count: c[definition.key] }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count || a.managerName.localeCompare(b.managerName));
    const rows: AccoladeStanding[] = [];
    sorted.forEach((r, i) => {
      const prev = rows[rows.length - 1];
      rows.push({ ...r, rank: prev && prev.count === r.count ? prev.rank : i + 1 });
    });
    return { definition, rows };
  });

  return { seasons: finished.map((s) => s.year), byFranchise, boards };
}

export function countsFor(result: AccoladesResult, franchiseId: string): AccoladeCounts {
  return result.byFranchise.get(franchiseId) ?? emptyCounts();
}
