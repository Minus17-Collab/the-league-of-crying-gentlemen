import type {
  DraftNightResult,
  GradablePick,
  RegradeResult,
} from "./types";

/**
 * Draft pick grading (see AGENTS.md Phase 3.5.2 / ROADMAP.md "Draft
 * grading" and `schema.sql`'s `draft_pick_grades` comment). Pure —
 * no I/O, no database calls, mirrors `lib/scoring/engine.ts`.
 * Loaded by plain Node too (scripts/compute-draft-grades.mjs imports
 * this file through type stripping) — keep it free of enums,
 * namespaces and `@/` imports.
 *
 * Two independent gradings share this module:
 *
 * 1. End-of-season Regrade v2 (position-adjusted VOE): needs only
 *    this league's own `draft_picks` + season points. A pick's
 *    positional draft slot is its 1-based order among same-position
 *    picks in its season (QB1 = first QB taken; a pick with no
 *    recorded season points still occupies its slot but is not
 *    graded). Expected points for (position, slot) come from a pooled
 *    decay curve: season points are first normalized per season
 *    (`adj = seasonPoints / scale`, where scale = that season's mean
 *    graded-pick points over the all-season pooled mean), averaged
 *    per (position, slot) across every locked season, and smoothed
 *    into a non-increasing-in-slot curve via isotonic
 *    regression (pool-adjacent-violators). The curve is trusted only
 *    up to slot L (the deepest slot with >= 2 samples, else >= 1);
 *    deeper slots reuse L's value. `voe = (adj - expected) * scale`
 *    reads back in that season's points. `regrade_grade` is an
 *    endpoint-inclusive percentile of voe within the pick's own
 *    season and position, banded by PERCENTILE_BANDS — the
 *    lowest-voe pick at a position in a season gets F and the
 *    highest gets A+, so scarce positions (K, D/ST) curve like QBs.
 *    Archive seasons (`seasons.exclude_from_alltime`, 2023) never
 *    feed this pool: callers pass `computeRegradeByPool`, which
 *    grades each archive season against itself alone.
 *
 * 2. Draft Night Grade (curved, ADP-based): needs external preseason
 *    ADP (see scripts/fetch-historical-adp.mjs). `draft_night_grade`
 *    IS curved — a percentile rank of `reach_value` within that
 *    season's draft class — because raw reach values aren't
 *    comparable across draft classes of different sizes/ADP sources.
 *
 * Picks with missing inputs (no season points, unknown position, or
 * no matched ADP) produce null outputs for the fields that depend on
 * that input, never a guessed value (see AGENTS.md "When requirements
 * are ambiguous").
 */

// Percentile cutoffs (0-1) shared by both curved grades: the Regrade's
// within-season-and-position voe percentile and the Draft Night
// Grade's within-season reach_value percentile. `min` is the minimum
// percentile required for that grade.
const PERCENTILE_BANDS: { min: number; grade: string }[] = [
  { min: 0.95, grade: "A+" },
  { min: 0.85, grade: "A" },
  { min: 0.75, grade: "A-" },
  { min: 0.6, grade: "B+" },
  { min: 0.45, grade: "B" },
  { min: 0.3, grade: "B-" },
  { min: 0.2, grade: "C+" },
  { min: 0.1, grade: "C" },
  { min: 0.05, grade: "C-" },
  { min: 0.02, grade: "D" },
  { min: Number.NEGATIVE_INFINITY, grade: "F" },
];

function bandFor(value: number, bands: { min: number; grade: string }[]): string {
  for (const band of bands) {
    if (value >= band.min) return band.grade;
  }
  return bands[bands.length - 1].grade;
}

/** Letter grade for a 0-1 percentile under the shared PERCENTILE_BANDS —
 * used for aggregates (e.g. a season report card, curved by its total VOE
 * among that season's managers), which is why it isn't part of the
 * per-pick Regrade path. */
export function letterForPercentile(p: number): string {
  return bandFor(p, PERCENTILE_BANDS);
}

/** Proper PAVA over ordered entries, non-increasing target. `round`
 * carries whatever axis the caller sorts on (draft round, positional
 * slot) — only `value` and `weight` are used. */
export function poolAdjacentViolatorsNonIncreasing(
  entries: { round: number; value: number; weight: number }[],
): number[] {
  type Block = { value: number; weight: number; count: number };
  const blocks: Block[] = entries.map((e) => ({
    value: e.value,
    weight: Math.max(e.weight, 0.0001),
    count: 1,
  }));

  let i = 0;
  while (i < blocks.length - 1) {
    if (blocks[i].value < blocks[i + 1].value) {
      const a = blocks[i];
      const b = blocks[i + 1];
      const mergedWeight = a.weight + b.weight;
      const merged: Block = {
        value: (a.value * a.weight + b.value * b.weight) / mergedWeight,
        weight: mergedWeight,
        count: a.count + b.count,
      };
      blocks.splice(i, 2, merged);
      i = Math.max(i - 1, 0);
    } else {
      i += 1;
    }
  }

  const flat: number[] = [];
  for (const block of blocks) {
    for (let k = 0; k < block.count; k += 1) flat.push(block.value);
  }
  return flat;
}

/**
 * End-of-season Regrade v2 for a set of picks. `picks` should be every
 * pick from every locked season (used to build the pooled per-position
 * expected-points curves and the season scales); `regrade_rank` is
 * computed within each pick's own `seasonId`, and `regrade_grade`
 * within its own `seasonId` and `position`.
 *
 * A pick is graded iff `seasonPoints != null && position != null`.
 * Ungraded picks still occupy their positional slot (they were still
 * the Nth of that position taken) and get `expectedPoints` when their
 * position has a curve, but null `voe`/`regradeGrade`/`regradeRank`.
 */
export function computeRegrade(picks: GradablePick[]): RegradeResult[] {
  // 1. Positional slot: within each (season, position), 1-based order
  //    by overallPick. Picks with null seasonPoints still occupy slots.
  const slotByPickId = new Map<string, number>();
  const bySeasonPosition = new Map<string, GradablePick[]>();
  for (const pick of picks) {
    if (pick.position == null) continue;
    const key = `${pick.seasonId}|${pick.position}`;
    const list = bySeasonPosition.get(key) ?? [];
    list.push(pick);
    bySeasonPosition.set(key, list);
  }
  for (const list of bySeasonPosition.values()) {
    [...list]
      .sort((a, b) => a.overallPick - b.overallPick)
      .forEach((pick, idx) => slotByPickId.set(pick.draftPickId, idx + 1));
  }

  // 2. Season scale over graded picks only: mean seasonPoints within
  //    the season over the pooled mean across all seasons. Defaults to
  //    1 when the pooled mean is 0, the season has no graded picks, or
  //    the season mean is <= 0 or not finite (a non-positive scale
  //    would invert the adjustment and produce NaN/Infinity voes).
  const seasonTotals = new Map<string, { total: number; count: number }>();
  let pooledTotal = 0;
  let pooledCount = 0;
  for (const pick of picks) {
    const points = pick.seasonPoints;
    if (points == null || pick.position == null) continue;
    const bucket = seasonTotals.get(pick.seasonId) ?? { total: 0, count: 0 };
    bucket.total += points;
    bucket.count += 1;
    seasonTotals.set(pick.seasonId, bucket);
    pooledTotal += points;
    pooledCount += 1;
  }
  const pooledMean = pooledCount > 0 ? pooledTotal / pooledCount : 0;
  const scaleBySeason = new Map<string, number>();
  for (const pick of picks) {
    if (scaleBySeason.has(pick.seasonId)) continue;
    const bucket = seasonTotals.get(pick.seasonId);
    const seasonMean = bucket != null ? bucket.total / bucket.count : 0;
    scaleBySeason.set(
      pick.seasonId,
      pooledMean !== 0 && Number.isFinite(seasonMean) && seasonMean > 0
        ? seasonMean / pooledMean
        : 1,
    );
  }

  // 3. Scale-adjusted points per graded pick, pooled into per-position
  //    per-slot means.
  const adjByPickId = new Map<string, number>();
  const slotTotalsByPosition = new Map<string, Map<number, { total: number; count: number }>>();
  for (const pick of picks) {
    const points = pick.seasonPoints;
    const position = pick.position;
    if (points == null || position == null) continue;
    const scale = scaleBySeason.get(pick.seasonId) ?? 1;
    const adj = points / scale;
    adjByPickId.set(pick.draftPickId, adj);
    const slot = slotByPickId.get(pick.draftPickId);
    if (slot == null) continue;
    const perSlot =
      slotTotalsByPosition.get(position) ?? new Map<number, { total: number; count: number }>();
    const bucket = perSlot.get(slot) ?? { total: 0, count: 0 };
    bucket.total += adj;
    bucket.count += 1;
    perSlot.set(slot, bucket);
    slotTotalsByPosition.set(position, perSlot);
  }

  // 4. Per-position expected curve: isotonic-smooth the slot means of
  //    slots 1..L that have samples, where L is the deepest slot with
  //    n >= 2 (else the deepest with n >= 1). Slots <= L without
  //    samples inherit the nearest lower sampled slot's smoothed value
  //    (or the lowest sampled slot's, if none is lower); slots > L
  //    reuse L's value. A position with no graded picks has no curve.
  const curveByPosition = new Map<
    string,
    { limit: number; expectedBySlot: (number | undefined)[] }
  >();
  for (const [position, perSlot] of slotTotalsByPosition) {
    let limit = 0;
    for (const [slot, bucket] of perSlot) {
      if (bucket.count >= 2) limit = Math.max(limit, slot);
    }
    if (limit === 0) {
      for (const slot of perSlot.keys()) limit = Math.max(limit, slot);
    }
    if (limit === 0) continue;
    const sampled = [...perSlot.entries()]
      .filter(([slot]) => slot <= limit)
      .sort(([a], [b]) => a - b);
    // `round` carries the slot index; PAVA ignores the field.
    const smoothed = poolAdjacentViolatorsNonIncreasing(
      sampled.map(([slot, bucket]) => ({
        round: slot,
        value: bucket.total / bucket.count,
        weight: bucket.count,
      })),
    );
    const expectedBySlot: (number | undefined)[] = new Array<number | undefined>(limit + 1);
    sampled.forEach(([slot], idx) => {
      expectedBySlot[slot] = smoothed[idx];
    });
    for (let slot = 1; slot <= limit; slot += 1) {
      if (expectedBySlot[slot] === undefined && slot > 1) {
        expectedBySlot[slot] = expectedBySlot[slot - 1];
      }
    }
    if (expectedBySlot[1] === undefined) {
      let lowest = 2;
      while (lowest <= limit && expectedBySlot[lowest] === undefined) lowest += 1;
      for (let slot = 1; slot < lowest; slot += 1) expectedBySlot[slot] = expectedBySlot[lowest];
    }
    curveByPosition.set(position, { limit, expectedBySlot });
  }

  const expectedAdj = (position: string, slot: number): number | null => {
    const curve = curveByPosition.get(position);
    if (curve == null) return null;
    return curve.expectedBySlot[Math.min(slot, curve.limit)] ?? null;
  };

  // 5. Per-pick expected points (back in that season's points) and voe.
  const graded = picks.map((pick) => {
    const slot =
      pick.position != null ? slotByPickId.get(pick.draftPickId) ?? null : null;
    const scale = scaleBySeason.get(pick.seasonId) ?? 1;
    const exp =
      pick.position != null && slot != null ? expectedAdj(pick.position, slot) : null;
    const expectedPoints = exp != null ? exp * scale : null;
    const adj = adjByPickId.get(pick.draftPickId) ?? null;
    const voe = adj != null && exp != null ? (adj - exp) * scale : null;
    return { pick, expectedPoints, voe };
  });

  // 6. Within-season rank (voe desc, 1-based) across the whole season,
  //    and per-(season, position) voe pools for the endpoint-inclusive
  //    percentile that produces regradeGrade.
  const rankBySeason = new Map<string, { draftPickId: string; voe: number }[]>();
  const voeBySeasonPosition = new Map<string, number[]>();
  for (const entry of graded) {
    if (entry.voe == null || entry.pick.position == null) continue;
    const rankList = rankBySeason.get(entry.pick.seasonId) ?? [];
    rankList.push({ draftPickId: entry.pick.draftPickId, voe: entry.voe });
    rankBySeason.set(entry.pick.seasonId, rankList);
    const posKey = `${entry.pick.seasonId}|${entry.pick.position}`;
    const voes = voeBySeasonPosition.get(posKey) ?? [];
    voes.push(entry.voe);
    voeBySeasonPosition.set(posKey, voes);
  }
  const rankByPickId = new Map<string, number>();
  for (const list of rankBySeason.values()) {
    list.sort((a, b) => b.voe - a.voe);
    list.forEach((entry, idx) => rankByPickId.set(entry.draftPickId, idx + 1));
  }
  for (const voes of voeBySeasonPosition.values()) voes.sort((a, b) => a - b);

  return graded.map(({ pick, expectedPoints, voe }) => {
    const percentile =
      voe != null && pick.position != null
        ? endpointPercentile(
            voeBySeasonPosition.get(`${pick.seasonId}|${pick.position}`) ?? [voe],
            voe,
          )
        : null;
    return {
      draftPickId: pick.draftPickId,
      expectedPoints,
      voe,
      regradeGrade: percentile != null ? bandFor(percentile, PERCENTILE_BANDS) : null,
      regradeRank: rankByPickId.get(pick.draftPickId) ?? null,
    };
  });
}

/**
 * Regrade with archive seasons pooled separately. Picks from seasons
 * flagged `exclude_from_alltime` (2023 — materially different scoring,
 * "not counted against anything") must not feed the expected-points
 * curves of counted seasons. Every non-archive pick is graded in one
 * pool, exactly as `computeRegrade` over those picks; each archive
 * season is graded alone against its own picks. Results are
 * concatenated: the counted pool first, then each archive season's.
 */
export function computeRegradeByPool(
  picks: GradablePick[],
  archiveSeasonIds: ReadonlySet<string>,
): RegradeResult[] {
  if (archiveSeasonIds.size === 0) return computeRegrade(picks);
  const counted = picks.filter((p) => !archiveSeasonIds.has(p.seasonId));
  const archiveBySeason = new Map<string, GradablePick[]>();
  for (const pick of picks) {
    if (!archiveSeasonIds.has(pick.seasonId)) continue;
    const list = archiveBySeason.get(pick.seasonId) ?? [];
    list.push(pick);
    archiveBySeason.set(pick.seasonId, list);
  }
  const results = computeRegrade(counted);
  for (const seasonPicks of archiveBySeason.values()) {
    results.push(...computeRegrade(seasonPicks));
  }
  return results;
}

/**
 * Draft Night Grade for a set of picks, curved within each pick's own
 * `seasonId` (a draft class). Picks with no matched ADP get null
 * `reachValue`/`draftNightGrade` and are excluded from other picks'
 * percentile calculation in that season.
 */
export function computeDraftNightGrade(picks: GradablePick[]): DraftNightResult[] {
  const withReach = picks.map((pick) => ({
    pick,
    reachValue: pick.adpAtPick != null ? pick.overallPick - pick.adpAtPick : null,
  }));

  const bySeasonSorted = new Map<string, number[]>();
  for (const entry of withReach) {
    if (entry.reachValue == null) continue;
    const list = bySeasonSorted.get(entry.pick.seasonId) ?? [];
    list.push(entry.reachValue);
    bySeasonSorted.set(entry.pick.seasonId, list);
  }
  for (const list of bySeasonSorted.values()) list.sort((a, b) => a - b);

  return withReach.map(({ pick, reachValue }) => {
    if (reachValue == null) {
      return { draftPickId: pick.draftPickId, reachValue: null, draftNightGrade: null };
    }
    const sorted = bySeasonSorted.get(pick.seasonId) ?? [reachValue];
    const percentile = percentileRank(sorted, reachValue);
    return {
      draftPickId: pick.draftPickId,
      reachValue,
      draftNightGrade: bandFor(percentile, PERCENTILE_BANDS),
    };
  });
}

/** Fraction of `sorted` strictly less than `value`, plus half the ties,
 * i.e. the standard mid-rank percentile. `sorted` must already be
 * ascending. */
function percentileRank(sorted: number[], value: number): number {
  if (sorted.length <= 1) return 0.5;
  let below = 0;
  let equal = 0;
  for (const v of sorted) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  return (below + equal / 2) / sorted.length;
}

/** Endpoint-inclusive percentile: the smallest value maps to 0 and the
 * largest to 1, so even a small pool (e.g. ~10 kickers in a season)
 * reaches both F and A+. Ties share their average rank. `sorted` must
 * already be ascending. */
export function endpointPercentile(sorted: number[], value: number): number {
  if (sorted.length <= 1) return 0.5;
  let below = 0;
  let equal = 0;
  for (const v of sorted) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  return (below + (equal - 1) / 2) / (sorted.length - 1);
}
