/**
 * Season-level draft summaries for the /draft page. Pure — no I/O, no
 * database calls; every input is already-stored data (draft_pick_grades
 * voe, lineup_entries points) per AGENTS.md "Scoring is data, never
 * code". Grades and VOE are used as stored, never recomputed; the only
 * shared math is the percentile/letter helpers imported from
 * lib/grading/draftGrades (one implementation per algorithm).
 *
 * Each helper answers for ONE season — callers group by season first.
 * The exception is `drafterCareers`, which aggregates the per-season
 * report cards into all-time drafting records.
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
  /** Sum of the stored voe across the manager's graded picks that season. */
  score: number;
  /** Endpoint percentile (0-1) of `score` among the season's managers. */
  percentile: number;
  letter: string;
  gradedPicks: number;
  best: { playerName: string | null; voe: number };
}

/** One card per manager with at least one graded pick (voe non-null;
 * position is not required): `score` is the sum of stored voe, and
 * `percentile`/`letter` curve the managers' totals against each other —
 * the best draft of the season is A+, the worst F. Sorted by score desc,
 * ties by managerName asc. */
/** Sum of stored voe (stored to 2 decimals), rounded back to cents so
 * float noise (0.1 + 0.2) never splits two equal totals into different
 * percentiles or labels. */
function totalVoe(picks: SummaryPick[]): number {
  return Math.round(picks.reduce((sum, p) => sum + (p.voe ?? 0), 0) * 100) / 100;
}

export function reportCards(picks: SummaryPick[]): ReportCard[] {
  const byFranchise = new Map<string, { managerName: string; graded: SummaryPick[] }>();
  for (const p of picks) {
    if (p.voe == null) continue;
    const bucket = byFranchise.get(p.franchiseId) ?? { managerName: p.managerName, graded: [] };
    bucket.graded.push(p);
    byFranchise.set(p.franchiseId, bucket);
  }

  const scores = [...byFranchise.values()]
    .map(({ graded }) => totalVoe(graded))
    .sort((a, b) => a - b);

  const cards: ReportCard[] = [];
  for (const [franchiseId, { managerName, graded }] of byFranchise) {
    const score = totalVoe(graded);
    const percentile = endpointPercentile(scores, score);
    let best = graded[0];
    for (const pick of graded) {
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
      percentile,
      letter: letterForPercentile(percentile),
      gradedPicks: graded.length,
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

export interface DrafterCareer {
  franchiseId: string;
  managerName: string;
  /** Graded seasons counted — the seasons whose report cards include
   * this manager (a season with no cards for them is not a draft). */
  drafts: number;
  /** Mean of the manager's yearly report-card percentile (0-1). */
  meanPercentile: number;
  /** Sum of the manager's yearly report-card scores (total VOE). */
  totalVoe: number;
}

/** All-time drafting record: the mean of a manager's yearly curved
 * report-card percentile across every season that produced a card for
 * them. `seasons` carries only eligible seasons (locked and not
 * exclude_from_alltime) — filtering is the caller's job. A manager
 * needs `minDrafts` graded seasons to be ranked. Sorted by
 * meanPercentile desc, franchiseId asc. */
export function drafterCareers(
  seasons: { year: number; cards: ReportCard[] }[],
  minDrafts = 2,
): DrafterCareer[] {
  const byFranchise = new Map<
    string,
    { managerName: string; percentiles: number[]; voeCents: number }
  >();
  for (const { cards } of seasons) {
    for (const card of cards) {
      const bucket = byFranchise.get(card.franchiseId) ?? {
        managerName: card.managerName,
        percentiles: [],
        voeCents: 0,
      };
      bucket.managerName = card.managerName;
      bucket.percentiles.push(card.percentile);
      // Integer cents, same convention as totalVoe(): no float noise.
      bucket.voeCents += Math.round(card.score * 100);
      byFranchise.set(card.franchiseId, bucket);
    }
  }
  const careers: DrafterCareer[] = [];
  for (const [franchiseId, bucket] of byFranchise) {
    const drafts = bucket.percentiles.length;
    if (drafts < minDrafts) continue;
    careers.push({
      franchiseId,
      managerName: bucket.managerName,
      drafts,
      // Rounded so equal means (e.g. (6/9 + 8/9)/2 and 7/9) tie exactly.
      meanPercentile:
        Math.round((bucket.percentiles.reduce((sum, p) => sum + p, 0) / drafts) * 1e9) / 1e9,
      totalVoe: bucket.voeCents / 100,
    });
  }
  return careers.sort(
    (a, b) => b.meanPercentile - a.meanPercentile || a.franchiseId.localeCompare(b.franchiseId),
  );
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
