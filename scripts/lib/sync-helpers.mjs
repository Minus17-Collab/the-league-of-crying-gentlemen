// Pure helpers for scripts/sync-espn.mjs.
//
// Everything here is free of I/O (dryRunFetch wraps but never calls fetch
// itself) so the whole module is unit-testable under Vitest. The sync
// script imports these; keep logic out of sync-espn.mjs when it can live
// here instead.

import { randomUUID } from "node:crypto";

/**
 * @typedef {{ step: string, ok: boolean, count: number, error?: string }} StepResult
 */

/**
 * Pick the season a sync should write to.
 *
 * Exactly one season may be unlocked at a time. Zero unlocked rows means
 * the season wasn't created; more than one means a stale season was left
 * open (for example a pre-created next-year row alongside the unfinished
 * current one) and the sync must fail loudly rather than guess.
 *
 * @template {{ is_locked: boolean }} T
 * @param {T[]} seasonRows
 * @returns {T}
 */
export function pickSyncSeason(seasonRows) {
  const unlocked = seasonRows.filter((row) => !row.is_locked);
  if (unlocked.length === 0) {
    throw new Error("No unlocked season found; create or unlock one before syncing.");
  }
  if (unlocked.length > 1) {
    const years = unlocked.map((row) => ("year" in row ? row.year : "?")).join(", ");
    throw new Error(`More than one unlocked season (${years}); lock the stale season before syncing.`);
  }
  return unlocked[0];
}

/**
 * Classify the fetched mSettings+mMatchup payload for the picked sync
 * season (P4c). Between lock-season --confirm creating the year+1
 * seasons row and the commissioner renewing the league on ESPN —
 * usually months — ESPN simply has no league for that year, which is a
 * quiet idle no-op, not a failure.
 *
 * `league` is the payload after leagueHistory unwrapping: `undefined`
 * when the endpoint answered `[]`, and main() passes `null` when ESPN
 * answered 404 — "ESPN has no league for that year at all". That, an
 * inactive league, or a missing/empty schedule is idle ONLY for a
 * brand-new season (zero teams rows in the DB): a season that already
 * synced teams and then reports no league is an outage, not an
 * unrenewed league — it must stay a loud failure so the failure notice
 * fires.
 *
 * @param {{ status?: { isActive?: boolean }, schedule?: unknown[] } | null | undefined} league
 * @param {number} teamCount teams rows stored for the picked DB season
 * @returns {{ status: "idle" | "fatal", detail: string } | { status: "ok" }}
 */
export function classifyLeaguePresence(league, teamCount) {
  const detail =
    league == null || typeof league !== "object"
      ? "ESPN has no league for this year"
      : league.status?.isActive !== true
      ? "league is not active"
      : !Array.isArray(league.schedule) || league.schedule.length === 0
        ? "no schedule yet"
        : null;
  if (detail == null) return { status: "ok" };
  return teamCount === 0 ? { status: "idle", detail } : { status: "fatal", detail };
}

/**
 * Week number of the championship matchup for a season, derived from its
 * format: single-elimination playoff of ceil(log2(playoffTeams)) rounds of
 * periodLength weeks each, starting after regularWeeks.
 *
 * Throws when periodLength is anything other than 1 (or absent, which
 * means 1): matchup periods and scoring periods only coincide at 1, so
 * two-week rounds need a different model (audit M-12).
 *
 * @param {{ regularWeeks: number, playoffTeams: number, periodLength?: number | null }} season
 * @returns {number}
 */
export function championshipWeek({ regularWeeks, playoffTeams, periodLength }) {
  const len = periodLength ?? 1;
  if (len !== 1) {
    throw new Error(`Unsupported playoff matchup period length ${len}; only 1 is supported.`);
  }
  return regularWeeks + Math.ceil(Math.log2(playoffTeams)) * len;
}

/**
 * Return new matchup objects with `isChampionship` set: true only for
 * winners-bracket games in the championship week. The old code flagged
 * the latest winners week *present in the payload*, which marked the
 * semifinal as the championship until the final appeared.
 *
 * @template {{ week: number, playoffBracket: string | null }} T
 * @param {T[]} matchups
 * @param {number} champWeek
 * @returns {Array<T & { isChampionship: boolean }>}
 */
export function flagChampionship(matchups, champWeek) {
  return matchups.map((m) => ({
    ...m,
    isChampionship: m.playoffBracket === "winners" && m.week === champWeek,
  }));
}

/**
 * Map an ESPN `playoffTierType` to our `playoff_bracket` value, or null
 * for "NONE", an absent tier, or a tier we don't know. The tier only
 * names the bracket — it never decides whether a week is playoff (that's
 * classifyPlayoff's job, PO1).
 *
 * @param {string | undefined} tierType
 * @returns {"winners" | "winners_consolation" | "losers_consolation" | null}
 */
export function mapPlayoffTier(tierType) {
  switch (tierType) {
    case "WINNERS_BRACKET":
    case "WINNERS_BRACKET_CHAMPIONSHIP":
      return "winners";
    case "WINNERS_CONSOLATION_LADDER":
      return "winners_consolation";
    case "LOSERS_CONSOLATION_LADDER":
      return "losers_consolation";
    default:
      return null;
  }
}

/**
 * Decide `isPlayoff`/`playoffBracket` for schedule entries (PO1). Whether
 * a week is playoff comes from the season row — week > regularWeeks —
 * never from ESPN's tier: view=mMatchup omits `playoffTierType` entirely,
 * which is how week 15 of 2026 was stored as five regular-season games.
 * The tier only names the bracket; an absent or unknown tier on a playoff
 * week yields a null bracket, collected into `untaggedWeeks` (sorted,
 * unique) so the caller can warn and mark the run partial. A real tier on
 * a regular-season week contradicts the season row and throws. Brackets
 * are never inferred from playoffSeed or standings — unknown stays null.
 *
 * @template {{ week: number, playoffTierType?: string }} T
 * @param {T[]} matchups
 * @param {{ regularWeeks: number }} opts
 * @returns {{ matchups: Array<T & { isPlayoff: boolean, playoffBracket: "winners" | "winners_consolation" | "losers_consolation" | null }>, untaggedWeeks: number[] }}
 */
export function classifyPlayoff(matchups, { regularWeeks }) {
  if (!Number.isInteger(regularWeeks) || regularWeeks <= 0) {
    throw new Error(`regularWeeks must be a positive integer, got ${regularWeeks}`);
  }
  const untagged = new Set();
  const out = matchups.map((m) => {
    const isPlayoff = m.week > regularWeeks;
    const bracket = mapPlayoffTier(m.playoffTierType);
    if (!isPlayoff && bracket !== null) {
      throw new Error(
        `ESPN tagged week ${m.week} as playoff tier ${m.playoffTierType} but the season has ${regularWeeks} regular weeks`,
      );
    }
    const playoffBracket = isPlayoff ? bracket : null;
    if (isPlayoff && playoffBracket === null) untagged.add(m.week);
    return { ...m, isPlayoff, playoffBracket };
  });
  return { matchups: out, untaggedWeeks: [...untagged].sort((a, b) => a - b) };
}

/**
 * Run one sync step, converting a throw into a failed StepResult so the
 * run can continue to the next step and report honestly.
 *
 * @param {string} step
 * @param {() => Promise<number>} fn resolves to the number of rows written
 * @returns {Promise<StepResult>}
 */
export async function runStep(step, fn) {
  try {
    const count = await fn();
    return { step, ok: true, count };
  } catch (err) {
    return { step, ok: false, count: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Fold step results into the run status written to sync_runs.
 *
 * @param {StepResult[]} steps
 * @returns {"success" | "partial" | "failed"}
 */
export function runStatus(steps) {
  const ok = steps.filter((s) => s.ok).length;
  if (ok === steps.length) return "success";
  if (ok === 0) return "failed";
  return "partial";
}

/**
 * Build the sync_runs.message value. Exact contract (parsed downstream):
 * {"season":2026,"week":13,"steps":[{"step":"transactions","ok":true,"count":9}]}
 * with an "error" key appended to failed steps only.
 *
 * @param {number} season
 * @param {number | null} week
 * @param {StepResult[]} steps
 * @returns {string}
 */
export function buildRunMessage(season, week, steps) {
  return JSON.stringify({
    season,
    week,
    steps: steps.map((s) => {
      /** @type {StepResult} */
      const entry = { step: s.step, ok: s.ok, count: s.count };
      if (s.error) entry.error = s.error;
      return entry;
    }),
  });
}

// Keys that carry ESPN member identity (names or member GUIDs). The SWID
// cookie is the account owner's member GUID, so none of these may reach a
// public artifact. Verified against the 2023-2026 archives: no member GUID
// remains anywhere else once these are removed.
const ESPN_IDENTITY_KEYS = new Set(["members", "owners", "primaryOwner", "memberId"]);

/**
 * Copy an ESPN league payload with member identity removed: every
 * `members`, `owners`, `primaryOwner` and `memberId` key stripped recursively. Raw archives may be
 * uploaded as artifacts of a PUBLIC repo, so owner GUIDs and member
 * profiles must never reach them. The input is not mutated.
 *
 * @template T
 * @param {T} data
 * @returns {T}
 */
export function sanitizeEspnPayload(data) {
  if (Array.isArray(data)) {
    return /** @type {T} */ (data.map((item) => sanitizeEspnPayload(item)));
  }
  if (data !== null && typeof data === "object") {
    const out = /** @type {Record<string, unknown>} */ ({});
    for (const [key, value] of Object.entries(data)) {
      if (ESPN_IDENTITY_KEYS.has(key)) continue;
      out[key] = sanitizeEspnPayload(value);
    }
    return /** @type {T} */ (out);
  }
  return data;
}

/**
 * Wrap a fetch implementation so any non-GET/HEAD request to the Supabase
 * origin rejects instead of hitting the network. Passed as `global.fetch`
 * to createClient under --dry-run, which makes "writes nothing" enforced
 * rather than hoped for. ESPN calls are unaffected (they don't go through
 * the Supabase client and are GETs anyway).
 *
 * @param {string} supabaseUrl
 * @param {typeof fetch} innerFetch
 * @returns {typeof fetch}
 */
export function dryRunFetch(supabaseUrl, innerFetch) {
  const origin = new URL(supabaseUrl).origin;
  /** @type {typeof fetch} */
  const guarded = (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (
      init?.method ??
      (typeof input === "object" && !(input instanceof URL) ? input.method : "GET")
    ).toUpperCase();
    if (url.startsWith(origin) && method !== "GET" && method !== "HEAD") {
      return Promise.reject(new Error(`[dry-run] blocked ${method} ${url}`));
    }
    return innerFetch(input, init);
  };
  return guarded;
}

/**
 * Shrink guard (M-06): refuse a replace/upsert when the new row set is
 * suspiciously smaller than what already exists — 0 new rows, or a drop
 * of more than maxDropPct. An expired cookie or private-league 200 can
 * hand back an empty roster/boxscore, and delete-then-insert (even inside
 * one transaction) would then erase a week. When nothing exists yet
 * there is nothing to shrink, so any newCount is allowed — that keeps a
 * legitimate first sync (and a genuinely empty week on an empty table)
 * working while still stopping silent wipes. A throw must STOP the run;
 * never override it.
 *
 * @param {number} existingCount rows currently stored for the slice
 * @param {number} newCount rows about to be written for the slice
 * @param {{ maxDropPct?: number, label?: string }} [opts]
 */
export function assertNotShrinking(existingCount, newCount, { maxDropPct = 20, label = "rows" } = {}) {
  if (existingCount <= 0) return;
  if (newCount === 0) {
    throw new Error(
      `${label}: refusing to replace ${existingCount} existing rows with 0 new rows (possible empty payload)`,
    );
  }
  const minAllowed = existingCount * (1 - maxDropPct / 100);
  if (newCount < minAllowed) {
    throw new Error(
      `${label}: ${newCount} new rows drops more than ${maxDropPct}% below ${existingCount} existing rows`,
    );
  }
}

/**
 * Normalize ESPN mTeam entries. Name resolution (I-L1): ESPN gives a
 * team either `name` or `location` + `nickname`; when all three are
 * missing or blank the join produces "" — which `??` would happily keep
 * — so the fallback must be `||`.
 *
 * @param {{ teams?: Array<Record<string, unknown>> }} league
 */
export function getTeams(league) {
  return (league.teams ?? []).map((t) => ({
    externalTeamId: String(t.id),
    name:
      t.name ||
      ([t.location, t.nickname].filter(Boolean).join(" ").trim() || `Team ${t.id}`),
    abbreviation: t.abbrev ?? null,
    logoUrl: t.logo ?? null,
    owners: Array.isArray(t.owners) ? t.owners : [],
    draftDayProjectedRank: t.draftDayProjectedRank ?? null,
  }));
}

/**
 * Resolve an ESPN team id to a teams.id or throw (I-L2). An unresolved
 * id would otherwise reach Postgres as NULL and fail with a not-null
 * violation that names neither the team nor the week.
 *
 * @param {Map<string, string>} teamIdByExternal espn_team_id -> teams.id
 * @param {string} externalTeamId
 * @param {number|string} week
 * @returns {string}
 */
export function requireTeamId(teamIdByExternal, externalTeamId, week) {
  const teamId = teamIdByExternal.get(externalTeamId);
  if (teamId == null) {
    throw new Error(`Unmatched ESPN team id ${externalTeamId} in week ${week}`);
  }
  return teamId;
}

/**
 * Pair each missing ESPN player id with a fresh `players` row whose id
 * is generated client-side, so the players row and its
 * player_external_ids row always come from the same tuple — never from
 * index-aligned insert-return ordering (F-10).
 *
 * @param {string[]} missingIds external ids with no player_external_ids row
 * @param {Array<{ playerId: string, fullName?: string, position?: string, nflTeam?: string | null }>} rosterEntries
 *        normalized roster entries to take name/position/team from; an id
 *        absent from the list yields an "Unknown"-style placeholder row
 * @returns {Array<{ id: string, externalId: string, row: { id: string, full_name: string, position: string, nfl_team: string | null } }>}
 */
export function buildPlayerLinkTuples(missingIds, rosterEntries) {
  const byId = new Map(rosterEntries.map((e) => [e.playerId, e]));
  return missingIds.map((externalId) => {
    const entry = byId.get(externalId);
    const id = randomUUID();
    return {
      id,
      externalId,
      row: {
        id,
        full_name: entry?.fullName ?? `Player ${externalId}`,
        position: entry?.position ?? "UNKNOWN",
        nfl_team: entry?.nflTeam ?? null,
      },
    };
  });
}

/**
 * @typedef {{ type?: string, fromTeamId?: number, toTeamId?: number, playerId?: number, fromLineupSlotId?: number, toLineupSlotId?: number }} EspnTxItem
 * @typedef {{ playerId: number, fromTeamId: number, toTeamId: number }} TradeMoveItem
 * @typedef {{ fromWeek: number | null, toWeek: number, teams: [number, number], items: TradeMoveItem[] }} TradeMove
 * @typedef {{ id: string | number, type?: string, status?: string, isPending?: boolean, teamId?: string | number | null, relatedTransactionId?: string | number | null, scoringPeriodId?: number, bidAmount?: number, processDate?: number, proposedDate?: number, items?: EspnTxItem[] }} EspnTransaction
 * @typedef {{ transactionId: string | number, espnType: string | undefined, relatedTransactionId?: string | number | null, tradeGroupId?: string | null, trade_id?: string | null, items?: Array<EspnTxItem | TradeMoveItem>, source?: string, acceptIds?: string[], received?: number[], sent?: number[] }} TransactionDetails
 * @typedef {{ externalId: string, week: number | null, type: "waiver" | "add" | "drop" | "trade", teamExternalId: string | null, counterpartyExternalId: string | null, faabSpent: number | null, occurredAt: string, details: TransactionDetails }} TransactionRow
 */

/**
 * Stable identity for an ESPN transaction record: its own id, as a
 * string. Replies to `mTransactions2&scoringPeriodId=W` can include
 * other periods, so the same record may arrive from several fetches —
 * dedupe on this key.
 *
 * @param {{ id: string | number }} t
 * @returns {string}
 */
export function transactionKey(t) {
  return String(t.id);
}

// Trade lifecycle records share one logical trade: TRADE_PROPOSAL ->
// TRADE_ACCEPT -> TRADE_UPHOLD, linked back to the proposal by
// relatedTransactionId. This map is only a membership test now — rows are
// never built from lifecycle records (TRADE_UPHOLD is a league vote whose
// teamId is a voter, and the proposal naming the real parties is usually
// absent). buildTradeRows derives trade rows from roster diffs instead.
const TRADE_RANK = {
  TRADE_PROPOSAL: 1,
  TRADE_ACCEPT: 2,
  TRADE_UPHOLD: 3,
};

/**
 * Map one ESPN transaction record to our `transactions.type` value, or
 * null when the record must not be stored. Classification keys off
 * `transaction.type` — items[] types only separate add from drop inside
 * FREEAGENT (a WAIVER's items are plain ADD/DROP, which is how the old
 * item-type logic recorded waiver wins as "add"/"drop" and showed 0
 * waivers — M-04). ROSTER and FUTURE_ROSTER are lineup moves, DRAFT is
 * covered by draft_picks, TRADE_DECLINE has no items and means "no
 * trade"; all return null. Only EXECUTED records classify — CANCELED,
 * PENDING and FAILED_* statuses never become rows.
 *
 * @param {Partial<EspnTransaction>} t
 * @returns {"waiver" | "add" | "drop" | "trade" | null}
 */
export function classifyTransaction(t) {
  if (t.status !== "EXECUTED" || t.isPending) return null;
  switch (t.type) {
    case "WAIVER":
      return "waiver";
    case "FREEAGENT":
      return (t.items ?? []).some((i) => (i?.type ?? "").toUpperCase() === "DROP")
        ? "drop"
        : "add";
    case "TRADE_PROPOSAL":
    case "TRADE_ACCEPT":
    case "TRADE_UPHOLD":
      return "trade";
    default:
      return null;
  }
}

/**
 * @param {EspnTransaction} t
 * @param {TransactionRow["type"]} type
 * @returns {TransactionRow}
 */
function toTransactionRow(t, type) {
  return {
    externalId: transactionKey(t),
    week: t.scoringPeriodId ?? null,
    type,
    teamExternalId: t.teamId != null ? String(t.teamId) : null,
    counterpartyExternalId: null,
    faabSpent: t.bidAmount != null && t.bidAmount > 0 ? t.bidAmount : null,
    occurredAt: new Date(t.processDate ?? t.proposedDate ?? Date.now()).toISOString(),
    details: {
      transactionId: t.id,
      espnType: t.type,
      relatedTransactionId: t.relatedTransactionId ?? null,
      tradeGroupId: null,
      // draft/trade grading joins on details->>'trade_id' (20260101000006_grading.sql);
      // only trade rows carry one, and buildTradeRows emits those.
      trade_id: null,
      items: t.items ?? [],
    },
  };
}

/**
 * Build normalized transaction rows from one or more mTransactions2
 * payloads (one per fetched scoringPeriodId). Records are deduped by
 * ESPN id across payloads — a reply can carry other periods' records —
 * and each row's `week` is the record's own scoringPeriodId, not the
 * fetched one. Trade lifecycle records are skipped entirely: trade rows
 * come from buildTradeRows, which derives them from roster diffs (P2b).
 *
 * @param {...({ transactions?: EspnTransaction[] } | EspnTransaction[])} payloads
 * @returns {TransactionRow[]}
 */
export function buildTransactionRows(...payloads) {
  const byId = new Map();
  for (const payload of payloads) {
    const list = Array.isArray(payload) ? payload : (payload?.transactions ?? []);
    for (const t of list) {
      const key = transactionKey(t);
      if (!byId.has(key)) byId.set(key, t);
    }
  }

  const rows = [];
  for (const t of byId.values()) {
    if (TRADE_RANK[t.type] !== undefined) continue;
    const type = classifyTransaction(t);
    if (type) rows.push(toTransactionRow(t, type));
  }
  return rows;
}

/**
 * Build trade rows from week-over-week roster changes, matched against
 * TRADE_ACCEPT evidence (P2b).
 *
 * ESPN's lifecycle records can't be trusted for parties: TRADE_UPHOLD is a
 * league member's veto/uphold vote (its teamId is the voter), and the
 * TRADE_PROPOSAL that names the traded players is usually absent once a
 * trade executes. Ground truth is the rosters: a player on team A in one
 * weekly snapshot and team B in the next — with no executed WAIVER or
 * FREEAGENT ADD explaining the pickup — moved by trade. Each such move is
 * matched to the lifecycle group (keyed by the proposal id the ACCEPT
 * records point back to) whose accepts name a move team in the right week;
 * the match only supplies the trade id and timestamps. Two rows are
 * emitted per matched trade, one per side, sharing details.trade_id —
 * the shape trade grading expects.
 *
 * @param {Array<{ week: number | null, payload: { teams?: Array<{ id: number, roster?: { entries?: Array<{ playerId: number }> } }> } }>} snapshots
 *        ordered oldest -> newest; week null = "latest" (no scoringPeriodId), always last
 * @param {...({ transactions?: EspnTransaction[] } | EspnTransaction[])} txPayloads   same input as buildTransactionRows
 * @returns {{ rows: TransactionRow[], unmatchedMoves: TradeMove[], unusedAccepts: string[] }}
 */
export function buildTradeRows(snapshots, ...txPayloads) {
  const byId = new Map();
  for (const payload of txPayloads) {
    const list = Array.isArray(payload) ? payload : (payload?.transactions ?? []);
    for (const t of list) {
      const key = transactionKey(t);
      if (!byId.has(key)) byId.set(key, t);
    }
  }

  // A pickup explained by an executed waiver/freeagent ADD is not a trade —
  // but only an ADD inside the move's own week window explains it. A
  // week-agnostic set let a later re-add of the same player to the same team
  // hide a real trade (2025 trade 843e2f35 lost player 4241416 to a week-8
  // ADD; P2b review).
  /** @type {Map<string, number[]>} `${playerId}>${toTeamId}` -> ADD scoringPeriodIds */
  const explained = new Map();
  for (const t of byId.values()) {
    if (t.status !== "EXECUTED" || t.isPending) continue;
    if (t.type !== "WAIVER" && t.type !== "FREEAGENT") continue;
    if (t.scoringPeriodId == null) continue;
    for (const item of t.items ?? []) {
      if ((item.type ?? "").toUpperCase() === "ADD" && item.playerId != null && item.toTeamId != null) {
        const key = `${item.playerId}>${item.toTeamId}`;
        const weeks = explained.get(key) ?? [];
        weeks.push(t.scoringPeriodId);
        explained.set(key, weeks);
      }
    }
  }

  /**
   * @param {number} playerId
   * @param {number} toTeamId
   * @param {number | null} fromWeek
   * @param {number} toWeek
   */
  const isExplained = (playerId, toTeamId, fromWeek, toWeek) =>
    (explained.get(`${playerId}>${toTeamId}`) ?? []).some(
      (w) => (fromWeek == null || w >= fromWeek) && w <= toWeek,
    );

  /** @param {{ payload?: { teams?: Array<{ id: number, roster?: { entries?: Array<{ playerId: number }> } }> } }} snap */
  const rosterOf = (snap) => {
    /** @type {Map<number, number>} */
    const map = new Map();
    for (const team of snap.payload?.teams ?? []) {
      for (const entry of team.roster?.entries ?? []) {
        if (entry.playerId != null) map.set(entry.playerId, team.id);
      }
    }
    return map;
  };

  /** @type {TradeMove[]} */
  const moves = [];
  for (let i = 0; i + 1 < snapshots.length; i++) {
    const a = snapshots[i];
    const b = snapshots[i + 1];
    const ra = rosterOf(a);
    const rb = rosterOf(b);
    const fromWeek = a.week;
    const toWeek = b.week ?? (a.week ?? 0) + 1;
    /** @type {Map<string, TradeMoveItem[]>} */
    const groups = new Map();
    for (const [playerId, fromTeamId] of ra) {
      const toTeamId = rb.get(playerId);
      if (toTeamId === undefined || toTeamId === fromTeamId) continue;
      if (!fromTeamId || !toTeamId) continue;
      if (isExplained(playerId, toTeamId, fromWeek, toWeek)) continue;
      const lo = Math.min(fromTeamId, toTeamId);
      const hi = Math.max(fromTeamId, toTeamId);
      const key = `${lo}|${hi}`;
      const items = groups.get(key) ?? [];
      items.push({ playerId, fromTeamId, toTeamId });
      groups.set(key, items);
    }
    for (const [key, items] of [...groups].sort(([ka], [kb]) => ka.localeCompare(kb, undefined, { numeric: true }))) {
      const [lo, hi] = key.split("|").map(Number);
      moves.push({ fromWeek, toWeek, teams: [lo, hi], items });
    }
  }

  // Trade candidates: the TRADE_* records grouped by trade id. A group
  // only counts when it holds at least one TRADE_ACCEPT (any status) —
  // a lone PROPOSAL/UPHOLD cluster is a vote or a dead offer.
  /**
   * @type {Map<string, { acceptIds: string[], acceptTeamIds: Set<number>, acceptWeeks: Set<number>, latestProposedDate: number | null, itemTeams: Set<number> }>}
   */
  const candidates = new Map();
  for (const t of byId.values()) {
    if (TRADE_RANK[t.type] === undefined) continue;
    const tradeId = String(t.relatedTransactionId ?? t.id);
    let c = candidates.get(tradeId);
    if (!c) {
      c = { acceptIds: [], acceptTeamIds: new Set(), acceptWeeks: new Set(), latestProposedDate: null, itemTeams: new Set() };
      candidates.set(tradeId, c);
    }
    for (const item of t.items ?? []) {
      for (const teamId of [item.fromTeamId, item.toTeamId]) {
        if (teamId != null && teamId !== 0) c.itemTeams.add(teamId);
      }
    }
    if (t.type === "TRADE_ACCEPT") {
      c.acceptIds.push(transactionKey(t));
      if (t.teamId != null && Number(t.teamId) !== 0) c.acceptTeamIds.add(Number(t.teamId));
      if (t.scoringPeriodId != null) c.acceptWeeks.add(t.scoringPeriodId);
      if (t.proposedDate != null) {
        c.latestProposedDate = Math.max(c.latestProposedDate ?? 0, t.proposedDate);
      }
    }
  }

  const used = new Set();
  /** @type {TransactionRow[]} */
  const rows = [];
  /** @type {TradeMove[]} */
  const unmatchedMoves = [];
  for (const move of moves) {
    /** @type {{ tradeId: string, c: { acceptIds: string[], acceptTeamIds: Set<number>, acceptWeeks: Set<number>, latestProposedDate: number | null, itemTeams: Set<number> } } | null} */
    let best = null;
    let bestDate = -Infinity;
    for (const [tradeId, c] of candidates) {
      if (used.has(tradeId) || c.acceptIds.length === 0) continue;
      if (![...c.acceptTeamIds].some((id) => move.teams.includes(id))) continue;
      if (![...c.acceptWeeks].some((w) => w === move.fromWeek || w === move.toWeek)) continue;
      if (c.itemTeams.size > 0 && ![...c.itemTeams].every((id) => move.teams.includes(id))) continue;
      const d = c.latestProposedDate ?? -Infinity;
      if (best === null || d > bestDate) {
        best = { tradeId, c };
        bestDate = d;
      }
    }
    if (best === null) {
      unmatchedMoves.push(move);
      continue;
    }
    used.add(best.tradeId);
    const { tradeId, c } = best;
    const week = c.acceptWeeks.size > 0 ? Math.max(...c.acceptWeeks) : null;
    const occurredAt = new Date(c.latestProposedDate ?? Date.now()).toISOString();
    for (const side of move.teams) {
      const other = move.teams[0] === side ? move.teams[1] : move.teams[0];
      rows.push({
        externalId: `${tradeId}:${side}`,
        week,
        type: "trade",
        teamExternalId: String(side),
        counterpartyExternalId: String(other),
        faabSpent: null,
        occurredAt,
        details: {
          transactionId: tradeId,
          espnType: "TRADE",
          trade_id: tradeId,
          tradeGroupId: tradeId,
          source: "roster-diff",
          acceptIds: c.acceptIds,
          received: move.items.filter((i) => i.toTeamId === side).map((i) => i.playerId),
          sent: move.items.filter((i) => i.fromTeamId === side).map((i) => i.playerId),
          items: move.items,
        },
      });
    }
  }

  const unusedAccepts = [...candidates.entries()]
    .filter(([id, c]) => c.acceptIds.length > 0 && !used.has(id))
    .map(([id]) => id);
  return { rows, unmatchedMoves, unusedAccepts };
}

/**
 * Pull the realized (statSourceId === 0) stat rows for exactly `week`
 * out of an `mBoxscore&scoringPeriodId=W` payload. Both filters are
 * needed: the schedule can carry entries for other matchup periods, and
 * each player's stats array can hold several weeks plus projections —
 * so the row is picked by scoringPeriodId, never "the first week found"
 * (F-04).
 *
 * @param {{ schedule?: Array<object> }} payload
 * @param {number} week
 * @returns {Array<{ externalId: string, stats: Record<string, number>, appliedTotal: number | null }>}
 */
export function statRowsForWeek(payload, week) {
  const entries = (payload?.schedule ?? [])
    .filter((m) => m.matchupPeriodId === week)
    .flatMap((m) => [
      ...(m.home?.rosterForCurrentScoringPeriod?.entries ?? []),
      ...(m.away?.rosterForCurrentScoringPeriod?.entries ?? []),
    ]);

  const rowsByExternal = new Map();
  for (const entry of entries) {
    const player = entry.playerPoolEntry?.player;
    if (!player || !Array.isArray(player.stats)) continue;
    const weekStats = player.stats.find(
      (s) => s.scoringPeriodId === week && s.statSourceId === 0,
    );
    if (!weekStats) continue;
    const externalId = String(entry.playerId);
    if (!rowsByExternal.has(externalId)) {
      rowsByExternal.set(externalId, {
        externalId,
        stats: weekStats.stats ?? {},
        appliedTotal: weekStats.appliedTotal ?? null,
      });
    }
  }
  return [...rowsByExternal.values()];
}
