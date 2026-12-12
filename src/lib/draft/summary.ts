/**
 * Season-level draft summaries for the /draft page. Pure — no I/O, no
 * database calls; every input is already-stored data (draft_pick_grades
 * voe, lineup_entries points) per AGENTS.md "Scoring is data, never
 * code". Grades and VOE are used as stored, never recomputed; the only
 * shared math is the percentile/letter helpers imported from
 * lib/grading/draftGrades (one implementation per algorithm).
 *
 * Each helper answers for ONE season — callers group by season first.
 */

import { endpointPercentile, letterForPercentile } from "@/lib/grading/draftGrades";

/** Structural input: `DraftBoardPick` from lib/data/league satisfies it. */
export interface SummaryPick {
  year: number;
  overallPick: number;
  round: number;
  franchiseId: string;
  managerName: string;
  playerName: string | null;
  position: string | null;
  seasonPoints: number | null;
  voe: number | null;
  regradeGrade: string | null;
}

/** Steal = highest stored voe, bust = lowest, among graded picks; ties go
 * to the earlier overall pick. `bust` is null when steal and bust resolve
 * to the same pick (one graded pick, or every voe equal). */
export function stealAndBust(picks: SummaryPick[]): {
  steal: SummaryPick | null;
  bust: SummaryPick | null;
} {
  // Earlier pick first, so `>`/`<` comparisons keep the earliest pick on ties.
  const graded = picks
    .filter((p) => p.voe != null)
    .sort((a, b) => a.overallPick - b.overallPick);
  let steal: SummaryPick | null = null;
  let bust: SummaryPick | null = null;
  for (const pick of graded) {
    const voe = pick.voe ?? 0;
    if (steal == null || voe > (steal.voe ?? 0)) steal = pick;
    if (bust == null || voe < (bust.voe ?? 0)) bust = pick;
  }
  if (bust === steal) bust = null;
  return { steal, bust };
}

export interface ReportCard {
  franchiseId: string;
  managerName: string;
  /** Mean endpoint percentile (0-1) of the manager's graded picks. */
  score: number;
  letter: string;
  gradedPicks: number;
  best: { playerName: string | null; voe: number };
}

/** One card per manager with at least one graded pick (voe and position
 * non-null): each graded pick's endpoint percentile within its own
 * position's season pool, averaged. Sorted by score desc, ties by
 * managerName asc. */
export function reportCards(picks: SummaryPick[]): ReportCard[] {
  const voesByPosition = new Map<string, number[]>();
  for (const p of picks) {
    if (p.voe == null || p.position == null) continue;
    const list = voesByPosition.get(p.position) ?? [];
    list.push(p.voe);
    voesByPosition.set(p.position, list);
  }
  for (const voes of voesByPosition.values()) voes.sort((a, b) => a - b);

  const byFranchise = new Map<
    string,
    { managerName: string; entries: { pick: SummaryPick; percentile: number }[] }
  >();
  for (const p of picks) {
    if (p.voe == null || p.position == null) continue;
    const percentile = endpointPercentile(voesByPosition.get(p.position) ?? [p.voe], p.voe);
    const bucket = byFranchise.get(p.franchiseId) ?? { managerName: p.managerName, entries: [] };
    bucket.entries.push({ pick: p, percentile });
    byFranchise.set(p.franchiseId, bucket);
  }

  const cards: ReportCard[] = [];
  for (const [franchiseId, { managerName, entries }] of byFranchise) {
    const score = entries.reduce((sum, e) => sum + e.percentile, 0) / entries.length;
    let best = entries[0]?.pick;
    for (const { pick } of entries) {
      const v = pick.voe ?? 0;
      const bv = best?.voe ?? 0;
      if (best == null || v > bv || (v === bv && pick.overallPick < best.overallPick)) {
        best = pick;
      }
    }
    cards.push({
      franchiseId,
      managerName,
      score,
      letter: letterForPercentile(score),
      gradedPicks: entries.length,
      best: { playerName: best?.playerName ?? null, voe: best?.voe ?? 0 },
    });
  }
  return cards.sort(
    (a, b) => b.score - a.score || a.managerName.localeCompare(b.managerName),
  );
}

/** "Best drafter" / "Worst drafter" for a card in a season's sorted
 * report cards. Every manager tied at the top (or bottom) score shares
 * the label; with fewer than 2 cards, or when everyone ties, nobody
 * gets one. */
export function drafterLabel(cards: ReportCard[], card: ReportCard): "best" | "worst" | null {
  if (cards.length < 2) return null;
  const top = Math.max(...cards.map((c) => c.score));
  const bottom = Math.min(...cards.map((c) => c.score));
  if (top === bottom) return null;
  if (card.score === top) return "best";
  if (card.score === bottom) return "worst";
  return null;
}

/** One lineup_entries row: the player, the team holding him, the week,
 * and the points he scored that week for that team (null = unscored). */
export interface GemEntry {
  playerId: string;
  teamId: string;
  week: number;
  points: number | null;
}

export interface UndraftedGem {
  playerId: string;
  name: string;
  position: string;
  /** Sum of the player's best (max non-null) points each week. */
  points: number;
  /** Distinct weeks on any league roster. */
  weeks: number;
  pickedUpBy: string;
  pickedUpWeek: number;
  franchiseId: string;
}

export interface UndraftedGems {
  qbs: UndraftedGem[];
  flex: UndraftedGem[];
}

/** Undrafted players who earned a roster spot: anyone appearing in
 * lineup_entries who is not in that season's draft_picks, rostered at
 * least 4 distinct weeks (any team). Points are the sum of his best row
 * each week (a player carried by two teams in one week is not
 * double-counted; a null-only week scores 0). `pickedUpBy`/`pickedUpWeek`
 * credit the team holding him in his earliest week — several teams that
 * week break by managerName asc. Ranked by points desc, name asc;
 * returns the top 3 QBs and top 5 RB/WR/TE (K and D/ST qualify for
 * neither list). */
export function undraftedGems(
  entries: GemEntry[],
  draftedPlayerIds: ReadonlySet<string>,
  players: ReadonlyMap<string, { name: string; position: string }>,
  teams: ReadonlyMap<string, { franchiseId: string; managerName: string }>,
): UndraftedGems {
  const MIN_WEEKS = 4;
  const FLEX_POSITIONS = new Set(["RB", "WR", "TE"]);

  const weeksByPlayer = new Map<
    string,
    Map<number, { maxPoints: number | null; teamIds: Set<string> }>
  >();
  for (const e of entries) {
    if (draftedPlayerIds.has(e.playerId)) continue;
    let weeks = weeksByPlayer.get(e.playerId);
    if (weeks == null) {
      weeks = new Map();
      weeksByPlayer.set(e.playerId, weeks);
    }
    let wk = weeks.get(e.week);
    if (wk == null) {
      wk = { maxPoints: null, teamIds: new Set<string>() };
      weeks.set(e.week, wk);
    }
    wk.teamIds.add(e.teamId);
    if (e.points != null && (wk.maxPoints == null || e.points > wk.maxPoints)) {
      wk.maxPoints = e.points;
    }
  }

  const rows: UndraftedGem[] = [];
  for (const [playerId, weeks] of weeksByPlayer) {
    if (weeks.size < MIN_WEEKS) continue;
    let points = 0;
    let earliest = Infinity;
    for (const [week, wk] of weeks) {
      points += wk.maxPoints ?? 0;
      if (week < earliest) earliest = week;
    }
    const holder = [...(weeks.get(earliest)?.teamIds ?? [])]
      .map((id) => teams.get(id) ?? { franchiseId: "", managerName: "Unknown" })
      .sort((a, b) => a.managerName.localeCompare(b.managerName))[0] ?? {
      franchiseId: "",
      managerName: "Unknown",
    };
    const player = players.get(playerId);
    rows.push({
      playerId,
      name: player?.name ?? "Unknown",
      position: player?.position ?? "",
      points,
      weeks: weeks.size,
      pickedUpBy: holder.managerName,
      pickedUpWeek: earliest,
      franchiseId: holder.franchiseId,
    });
  }
  rows.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));

  return {
    qbs: rows.filter((r) => r.position === "QB").slice(0, 3),
    flex: rows.filter((r) => FLEX_POSITIONS.has(r.position)).slice(0, 5),
  };
}
