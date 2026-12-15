// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  assertNotShrinking,
  buildPlayerLinkTuples,
  buildRunMessage,
  buildTradeRows,
  buildTransactionRows,
  championshipWeek,
  classifyLeaguePresence,
  classifyPlayoff,
  classifyTransaction,
  dryRunFetch,
  flagChampionship,
  getTeams,
  mapPlayoffTier,
  pickSyncSeason,
  requireTeamId,
  runStatus,
  runStep,
  sanitizeEspnPayload,
  statRowsForWeek,
  transactionKey,
} from "./sync-helpers.mjs";

describe("pickSyncSeason", () => {
  it("returns the unlocked season row", () => {
    const row = { id: "season-2026", year: 2026, is_locked: false };
    expect(pickSyncSeason([row])).toBe(row);
  });

  it("throws when no season is unlocked", () => {
    expect(() => pickSyncSeason([{ year: 2025, is_locked: true }])).toThrow(/unlocked/i);
  });

  it("throws when more than one season is unlocked", () => {
    expect(() =>
      pickSyncSeason([
        { year: 2026, is_locked: false },
        { year: 2027, is_locked: false },
      ]),
    ).toThrow(/more than one/i);
  });
});

describe("classifyLeaguePresence", () => {
  const live = { status: { isActive: true }, schedule: [{ matchupPeriodId: 1 }] };

  it("is ok for an active league with a schedule, whatever the team count", () => {
    expect(classifyLeaguePresence(live, 0)).toEqual({ status: "ok" });
    expect(classifyLeaguePresence(live, 10)).toEqual({ status: "ok" });
  });

  it("is idle for an unrenewed brand-new season (zero DB teams)", () => {
    expect(classifyLeaguePresence({ status: { isActive: false } }, 0)).toEqual({
      status: "idle",
      detail: "league is not active",
    });
    expect(
      classifyLeaguePresence({ status: { isActive: true }, schedule: [] }, 0),
    ).toEqual({ status: "idle", detail: "no schedule yet" });
    expect(classifyLeaguePresence({ status: { isActive: true } }, 0)).toEqual({
      status: "idle",
      detail: "no schedule yet",
    });
  });

  it("is idle for no league at all (404 or leagueHistory []) only while the season has no teams", () => {
    for (const league of [undefined, null]) {
      expect(classifyLeaguePresence(league, 0)).toEqual({
        status: "idle",
        detail: "ESPN has no league for this year",
      });
      expect(classifyLeaguePresence(league, 1)).toEqual({
        status: "fatal",
        detail: "ESPN has no league for this year",
      });
    }
  });

  it("treats a payload with a schedule but no status as not active", () => {
    const noStatus = { schedule: [{ matchupPeriodId: 1 }] };
    expect(classifyLeaguePresence(noStatus, 0)).toEqual({ status: "idle", detail: "league is not active" });
    expect(classifyLeaguePresence(noStatus, 1)).toEqual({ status: "fatal", detail: "league is not active" });
  });

  it("is fatal, not idle, when the season already has teams", () => {
    expect(classifyLeaguePresence({ status: { isActive: false } }, 10)).toEqual({
      status: "fatal",
      detail: "league is not active",
    });
    expect(
      classifyLeaguePresence({ status: { isActive: true }, schedule: [] }, 10),
    ).toEqual({ status: "fatal", detail: "no schedule yet" });
    expect(
      classifyLeaguePresence({ status: { isActive: true }, schedule: undefined }, 10),
    ).toEqual({ status: "fatal", detail: "no schedule yet" });
  });
});

describe("championshipWeek", () => {
  it("returns 17 for 14 regular weeks and 8 playoff teams", () => {
    expect(championshipWeek({ regularWeeks: 14, playoffTeams: 8, periodLength: 1 })).toBe(17);
  });

  it("returns 17 for 14 regular weeks and 6 playoff teams (3 rounds, byes)", () => {
    expect(championshipWeek({ regularWeeks: 14, playoffTeams: 6, periodLength: 1 })).toBe(17);
  });

  it("throws when the playoff matchup period length is not 1", () => {
    expect(() => championshipWeek({ regularWeeks: 14, playoffTeams: 8, periodLength: 2 })).toThrow(
      /period length/i,
    );
  });
});

describe("flagChampionship", () => {
  const game = (week: number, playoffBracket: string | null) => ({ week, playoffBracket });

  it("flags only winners-bracket games in the championship week", () => {
    const flagged = flagChampionship(
      [game(16, "winners"), game(17, "winners"), game(17, "losers_consolation"), game(10, null)],
      17,
    );
    expect(flagged.map((m) => m.isChampionship)).toEqual([false, true, false, false]);
  });

  it("flags nothing when only earlier winners-bracket weeks are present", () => {
    const flagged = flagChampionship([game(15, "winners"), game(16, "winners")], 17);
    expect(flagged.every((m) => m.isChampionship === false)).toBe(true);
  });

  it("does not mutate the input objects", () => {
    const input = [game(17, "winners")];
    flagChampionship(input, 17);
    expect(input[0]).not.toHaveProperty("isChampionship");
  });
});

describe("classifyPlayoff", () => {
  const matchup = (week: number, playoffTierType?: string) => ({ week, playoffTierType });

  it("flags a playoff week with no tier as untagged: isPlayoff true, bracket null", () => {
    const result = classifyPlayoff([matchup(15)], { regularWeeks: 14 });
    expect(result.matchups[0]).toMatchObject({
      week: 15,
      isPlayoff: true,
      playoffBracket: null,
    });
    expect(result.untaggedWeeks).toEqual([15]);
  });

  it("treats an explicit NONE tier on a playoff week the same: untagged", () => {
    const result = classifyPlayoff([matchup(15, "NONE")], { regularWeeks: 14 });
    expect(result.matchups[0]).toMatchObject({ isPlayoff: true, playoffBracket: null });
    expect(result.untaggedWeeks).toEqual([15]);
  });

  it.each([
    ["WINNERS_BRACKET", "winners"],
    ["WINNERS_BRACKET_CHAMPIONSHIP", "winners"],
    ["WINNERS_CONSOLATION_LADDER", "winners_consolation"],
    ["LOSERS_CONSOLATION_LADDER", "losers_consolation"],
  ])("maps tier %s to bracket %s on a playoff week", (tier, bracket) => {
    expect(mapPlayoffTier(tier)).toBe(bracket);
    const result = classifyPlayoff([matchup(15, tier)], { regularWeeks: 14 });
    expect(result.matchups[0]).toMatchObject({ isPlayoff: true, playoffBracket: bracket });
    expect(result.untaggedWeeks).toEqual([]);
  });

  it("leaves regular-season weeks regular, tier or not", () => {
    for (const input of [matchup(14), matchup(14, "NONE")]) {
      const result = classifyPlayoff([input], { regularWeeks: 14 });
      expect(result.matchups[0]).toMatchObject({ isPlayoff: false, playoffBracket: null });
      expect(result.untaggedWeeks).toEqual([]);
    }
  });

  it("throws when ESPN tags a regular-season week with a playoff tier", () => {
    expect(() => classifyPlayoff([matchup(14, "WINNERS_BRACKET")], { regularWeeks: 14 })).toThrow(
      /week 14/,
    );
  });

  it("throws when regularWeeks is not a positive integer", () => {
    for (const bad of [0, -1, 14.5, NaN]) {
      expect(() => classifyPlayoff([matchup(15)], { regularWeeks: bad })).toThrow(/regularWeeks/);
    }
  });

  it("reports untagged weeks sorted and unique", () => {
    const result = classifyPlayoff([matchup(17), matchup(15), matchup(17)], { regularWeeks: 14 });
    expect(result.untaggedWeeks).toEqual([15, 17]);
  });

  it("replays 2025: rebuilt tiers reproduce every stored isPlayoff/playoffBracket", () => {
    const history = JSON.parse(
      readFileSync(new URL("../../data/history/matchups-by-season.json", import.meta.url), "utf8"),
    ) as Record<
      string,
      Array<{ week: number; isPlayoff: boolean; playoffBracket: string | null }>
    >;
    const stored = history["2025"];
    expect(stored).toBeDefined();
    const tierOf: Record<string, string> = {
      winners: "WINNERS_BRACKET",
      winners_consolation: "WINNERS_CONSOLATION_LADDER",
      losers_consolation: "LOSERS_CONSOLATION_LADDER",
    };
    const inputs = stored.map((r) => ({
      week: r.week,
      playoffTierType: r.playoffBracket === null ? "NONE" : tierOf[r.playoffBracket],
    }));
    const { matchups, untaggedWeeks } = classifyPlayoff(inputs, { regularWeeks: 14 });
    expect(
      matchups.map((m) => [m.isPlayoff, m.playoffBracket]),
    ).toEqual(stored.map((r) => [r.isPlayoff, r.playoffBracket]));
    const counts = { regular: 0, winners: 0, winners_consolation: 0, losers_consolation: 0 };
    for (const r of stored) {
      if (!r.isPlayoff) counts.regular++;
      else if (r.playoffBracket === "winners") counts.winners++;
      else if (r.playoffBracket === "winners_consolation") counts.winners_consolation++;
      else if (r.playoffBracket === "losers_consolation") counts.losers_consolation++;
    }
    expect(counts).toEqual({
      regular: 70,
      winners: 7,
      winners_consolation: 5,
      losers_consolation: 3,
    });
    expect(untaggedWeeks).toEqual([]);
  });
});

describe("runStep", () => {
  it("records the count when the step succeeds", async () => {
    await expect(runStep("stats", async () => 42)).resolves.toEqual({
      step: "stats",
      ok: true,
      count: 42,
    });
  });

  it("captures the error message when the step throws", async () => {
    await expect(
      runStep("rosters", async () => {
        throw new Error("boom");
      }),
    ).resolves.toEqual({ step: "rosters", ok: false, count: 0, error: "boom" });
  });
});

describe("runStatus", () => {
  it("is success when every step is ok", () => {
    expect(
      runStatus([
        { step: "a", ok: true, count: 1 },
        { step: "b", ok: true, count: 2 },
      ]),
    ).toBe("success");
  });

  it("is partial when some steps are ok", () => {
    expect(
      runStatus([
        { step: "a", ok: true, count: 2 },
        { step: "b", ok: false, count: 0, error: "x" },
      ]),
    ).toBe("partial");
  });

  it("is failed when no step is ok", () => {
    expect(
      runStatus([
        { step: "a", ok: false, count: 0, error: "x" },
        { step: "b", ok: false, count: 0, error: "y" },
      ]),
    ).toBe("failed");
  });
});

describe("buildRunMessage", () => {
  it("emits the exact JSON contract parsed downstream", () => {
    expect(buildRunMessage(2026, 13, [{ step: "transactions", ok: true, count: 9 }])).toBe(
      '{"season":2026,"week":13,"steps":[{"step":"transactions","ok":true,"count":9}]}',
    );
  });

  it("includes the error field only when a step failed", () => {
    const parsed = JSON.parse(
      buildRunMessage(2026, 13, [
        { step: "matchups", ok: true, count: 15 },
        { step: "stats", ok: false, count: 0, error: "ESPN 504" },
      ]),
    ) as { steps: Array<Record<string, unknown>> };
    expect(parsed.steps[0]).not.toHaveProperty("error");
    expect(parsed.steps[1]).toEqual({ step: "stats", ok: false, count: 0, error: "ESPN 504" });
  });
});

describe("sanitizeEspnPayload", () => {
  it("strips members and teams[].owners without mutating the input", () => {
    const payload = {
      members: [{ id: "m1", displayName: "Real Name" }],
      teams: [{ id: 1, name: "Team A", owners: ["{GUID-1}"] }],
      schedule: [{ home: { teamId: 1 } }],
    };
    const clean = sanitizeEspnPayload(payload);
    expect(clean).not.toHaveProperty("members");
    expect(clean.teams[0]).toEqual({ id: 1, name: "Team A" });
    expect(clean.schedule).toEqual([{ home: { teamId: 1 } }]);
    expect(payload.members).toHaveLength(1);
    expect(payload.teams[0].owners).toEqual(["{GUID-1}"]);
  });

  it("strips owners nested inside arrays", () => {
    const clean = sanitizeEspnPayload({ a: [{ owners: ["g"], keep: 1 }] });
    expect(clean).toEqual({ a: [{ keep: 1 }] });
  });

  it("strips member GUIDs under primaryOwner and memberId", () => {
    const clean = sanitizeEspnPayload({
      teams: [{ id: 1, primaryOwner: "{GUID-1}" }],
      transactions: [{ id: "t1", memberId: "{GUID-2}", items: [{ playerId: 5 }] }],
      picks: [{ overallPickNumber: 1, memberId: "{GUID-3}" }],
    });
    expect(clean).toEqual({
      teams: [{ id: 1 }],
      transactions: [{ id: "t1", items: [{ playerId: 5 }] }],
      picks: [{ overallPickNumber: 1 }],
    });
    expect(JSON.stringify(clean)).not.toContain("GUID");
  });
});

describe("dryRunFetch", () => {
  const supabaseUrl = "https://project.supabase.co";

  it("rejects non-GET requests to the Supabase URL without calling through", async () => {
    const inner = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}")));
    const guarded = dryRunFetch(supabaseUrl, inner);
    await expect(
      guarded(`${supabaseUrl}/rest/v1/matchups`, { method: "DELETE" }),
    ).rejects.toThrow(/dry-run/);
    await expect(
      guarded(`${supabaseUrl}/rest/v1/teams`, { method: "POST", body: "[]" }),
    ).rejects.toThrow(/dry-run/);
    expect(inner).not.toHaveBeenCalled();
  });

  it("passes GET and HEAD requests to the Supabase URL through", async () => {
    const inner = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}")));
    const guarded = dryRunFetch(supabaseUrl, inner);
    await guarded(`${supabaseUrl}/rest/v1/seasons?select=year`);
    await guarded(`${supabaseUrl}/rest/v1/seasons`, { method: "HEAD" });
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it("does not guard non-Supabase hosts", async () => {
    const inner = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}")));
    const guarded = dryRunFetch(supabaseUrl, inner);
    await guarded("https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl", { method: "GET" });
    expect(inner).toHaveBeenCalledOnce();
  });
});

describe("sync-espn.mjs source guard", () => {
  it("derives no season or week from the wall clock (F-01)", () => {
    const source = readFileSync(new URL("../sync-espn.mjs", import.meta.url), "utf8");
    expect(source).not.toMatch(/getFullYear\(/);
  });
});

describe("assertNotShrinking", () => {
  it("throws on 0 new rows when rows exist", () => {
    expect(() => assertNotShrinking(100, 0, { label: "matchups week 3" })).toThrow(/0 new rows/);
  });

  it("throws when the new count drops more than maxDropPct below existing", () => {
    expect(() => assertNotShrinking(100, 79)).toThrow(/20%/);
    expect(() => assertNotShrinking(100, 10, { maxDropPct: 50 })).toThrow(/50%/);
  });

  it("passes at exactly the allowed threshold and on growth", () => {
    expect(() => assertNotShrinking(100, 80)).not.toThrow();
    expect(() => assertNotShrinking(100, 140)).not.toThrow();
  });

  it("passes on any count when nothing exists yet", () => {
    expect(() => assertNotShrinking(0, 0)).not.toThrow();
    expect(() => assertNotShrinking(0, 5)).not.toThrow();
  });
});

describe("getTeams", () => {
  it("falls back to 'Team <id>' when name, location and nickname are all blank (I-L1)", () => {
    const [team] = getTeams({ teams: [{ id: 7, name: null, location: "", nickname: "" }] });
    expect(team.name).toBe("Team 7");
    expect(team.externalTeamId).toBe("7");
  });

  it("uses t.name when present", () => {
    const [team] = getTeams({ teams: [{ id: 7, name: "Crying Gents" }] });
    expect(team.name).toBe("Crying Gents");
  });

  it("joins location and nickname when name is absent", () => {
    const [team] = getTeams({ teams: [{ id: 7, location: "Crying", nickname: "Gents" }] });
    expect(team.name).toBe("Crying Gents");
  });
});

describe("requireTeamId", () => {
  it("returns the mapped team id", () => {
    const map = new Map([["9", "uuid-9"]]);
    expect(requireTeamId(map, "9", 3)).toBe("uuid-9");
  });

  it("throws naming the unmatched ESPN team id and week (I-L2)", () => {
    const map = new Map([["1", "uuid-1"]]);
    expect(() => requireTeamId(map, "9", 3)).toThrow("Unmatched ESPN team id 9 in week 3");
  });
});

describe("buildPlayerLinkTuples", () => {
  const entries = [
    { playerId: "222", fullName: "Player Two", position: "RB", nflTeam: "KC" },
    { playerId: "111", fullName: "Player One", position: "QB", nflTeam: null },
  ];

  it("pairs each external id with a client-generated player uuid, order aside", () => {
    const tuples = buildPlayerLinkTuples(["222", "111"], entries);
    expect(tuples).toHaveLength(2);
    const byExt = new Map(tuples.map((t) => [t.externalId, t]));
    const one = byExt.get("111");
    const two = byExt.get("222");
    expect(one?.row.id).toBe(one?.id);
    expect(one?.row.full_name).toBe("Player One");
    expect(one?.row.position).toBe("QB");
    expect(one?.row.nfl_team).toBeNull();
    expect(two?.row.full_name).toBe("Player Two");
    expect(two?.row.nfl_team).toBe("KC");
    expect(one?.id).toBeTruthy();
    expect(one?.id).not.toBe(two?.id);
    expect(one?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("produces a placeholder row when no roster entry matches", () => {
    const [t] = buildPlayerLinkTuples(["999"], entries);
    expect(t.externalId).toBe("999");
    expect(t.row).toEqual({
      id: t.id,
      full_name: "Player 999",
      position: "UNKNOWN",
      nfl_team: null,
    });
  });
});

describe("transactionKey", () => {
  it("returns the ESPN id as a string", () => {
    expect(transactionKey({ id: "85be9c54-8f1b-4e7c-bedb-d2fd34a718b6" })).toBe(
      "85be9c54-8f1b-4e7c-bedb-d2fd34a718b6",
    );
    expect(transactionKey({ id: 42 })).toBe("42");
  });
});

describe("classifyTransaction", () => {
  const base = { status: "EXECUTED", isPending: false, items: [] };

  it("excludes ROSTER, FUTURE_ROSTER, DRAFT and TRADE_DECLINE records", () => {
    for (const type of ["ROSTER", "FUTURE_ROSTER", "DRAFT", "TRADE_DECLINE"]) {
      expect(classifyTransaction({ ...base, type })).toBeNull();
    }
  });

  it("classifies only EXECUTED records", () => {
    for (const status of ["CANCELED", "PENDING", "FAILED_INVALIDPLAYERSOURCE"]) {
      expect(classifyTransaction({ ...base, type: "WAIVER", status })).toBeNull();
    }
    expect(classifyTransaction({ ...base, type: "WAIVER", isPending: true })).toBeNull();
  });

  it("classifies WAIVER by transaction.type, not item types (M-04)", () => {
    const tx = {
      ...base,
      type: "WAIVER",
      items: [
        { type: "ADD", toTeamId: 5 },
        { type: "DROP", fromTeamId: 5 },
      ],
    };
    expect(classifyTransaction(tx)).toBe("waiver");
  });

  it("classifies FREEAGENT as drop when a DROP item is present, else add", () => {
    expect(
      classifyTransaction({
        ...base,
        type: "FREEAGENT",
        items: [
          { type: "ADD", toTeamId: 5 },
          { type: "DROP", fromTeamId: 5 },
        ],
      }),
    ).toBe("drop");
    expect(
      classifyTransaction({ ...base, type: "FREEAGENT", items: [{ type: "ADD", toTeamId: 5 }] }),
    ).toBe("add");
  });

  it("classifies executed trade lifecycle records as trade", () => {
    for (const type of ["TRADE_PROPOSAL", "TRADE_ACCEPT", "TRADE_UPHOLD"]) {
      expect(classifyTransaction({ ...base, type })).toBe("trade");
    }
    expect(classifyTransaction({ ...base, type: "TRADE_ACCEPT", status: "PENDING" })).toBeNull();
  });
});

describe("buildTransactionRows", () => {
  it("emits no trade rows for a full PROPOSAL/ACCEPT/UPHOLD lifecycle (P2b)", () => {
    const proposal = {
      id: "p1", type: "TRADE_PROPOSAL", status: "EXECUTED", teamId: 2, scoringPeriodId: 9,
      items: [{ type: "TRADE", fromTeamId: 2, toTeamId: 6 }, { type: "TRADE", fromTeamId: 6, toTeamId: 2 }],
    };
    const accept = { id: "a1", type: "TRADE_ACCEPT", teamId: 6, relatedTransactionId: "p1", scoringPeriodId: 9, items: [] };
    const uphold = { id: "u1", type: "TRADE_UPHOLD", status: "EXECUTED", teamId: 2, relatedTransactionId: "p1", scoringPeriodId: 9, items: [] };
    // Trade rows come from buildTradeRows (roster diffs), never from the
    // lifecycle records: UPHOLD is a league vote whose teamId is a voter.
    expect(buildTransactionRows({ transactions: [proposal, accept, uphold] })).toHaveLength(0);
    expect(buildTransactionRows({ transactions: [accept, uphold] })).toHaveLength(0);
  });

  const tx = (over: Record<string, unknown>) => ({
    id: "t-1",
    type: "FREEAGENT",
    status: "EXECUTED",
    isPending: false,
    scoringPeriodId: 5,
    teamId: 3,
    bidAmount: 0,
    ...over,
  });

  it("keeps rows from both payloads, keyed by each record's own scoringPeriodId", () => {
    const p1 = { transactions: [tx({ id: "a", scoringPeriodId: 1, type: "WAIVER", bidAmount: 12 })] };
    const p2 = { transactions: [tx({ id: "b", scoringPeriodId: 2 })] };
    const rows = buildTransactionRows(p1, p2);
    expect(rows).toHaveLength(2);
    const byId = new Map(rows.map((r) => [r.externalId, r]));
    expect(byId.get("a")).toMatchObject({ week: 1, type: "waiver", faabSpent: 12 });
    expect(byId.get("b")).toMatchObject({ week: 2, type: "add", faabSpent: null });
  });

  it("dedupes the same ESPN id arriving in multiple payloads", () => {
    const record = tx({ id: "a", scoringPeriodId: 7 });
    const rows = buildTransactionRows(
      { transactions: [record] },
      { transactions: [record, tx({ id: "b", scoringPeriodId: 8 })] },
    );
    expect(rows.map((r) => r.externalId).sort()).toEqual(["a", "b"]);
    expect(rows.find((r) => r.externalId === "a")?.week).toBe(7);
  });

  it("emits no row for an executed trade lifecycle (P2b)", () => {
    const items = [
      { type: "TRADE", fromTeamId: 1, toTeamId: 2, playerId: 11 },
      { type: "TRADE", fromTeamId: 2, toTeamId: 1, playerId: 22 },
    ];
    const payloads = [
      { transactions: [tx({ id: "p1", type: "TRADE_PROPOSAL", status: "EXECUTED", teamId: 1, scoringPeriodId: 7, items })] },
      {
        transactions: [
          tx({ id: "a1", type: "TRADE_ACCEPT", status: "EXECUTED", teamId: 1, scoringPeriodId: 7, relatedTransactionId: "p1", items }),
          tx({ id: "u1", type: "TRADE_UPHOLD", status: "EXECUTED", teamId: 2, scoringPeriodId: 8, relatedTransactionId: "a1", items }),
        ],
      },
    ];
    const rows = buildTransactionRows(...payloads);
    expect(rows.filter((r) => r.type === "trade")).toHaveLength(0);
    expect(rows).toHaveLength(0);
  });

  it("produces no row for a declined or merely proposed trade", () => {
    const payloads = [
      {
        transactions: [
          tx({ id: "p1", type: "TRADE_PROPOSAL", status: "PENDING", isPending: true }),
          tx({ id: "d1", type: "TRADE_DECLINE", status: "EXECUTED", relatedTransactionId: "p1" }),
        ],
      },
    ];
    expect(buildTransactionRows(...payloads)).toHaveLength(0);
  });

  it("keeps records whose scoringPeriodId differs from the fetched week", () => {
    const rows = buildTransactionRows({
      transactions: [tx({ id: "fut", scoringPeriodId: 8, type: "FREEAGENT" })],
    });
    expect(rows[0]?.week).toBe(8);
  });
});

describe("statRowsForWeek", () => {
  const player = (id: number, stats: object[]) => ({
    playerId: id,
    playerPoolEntry: { player: { fullName: `P${id}`, stats } },
  });
  const stat = (scoringPeriodId: number, appliedTotal: number, statSourceId = 0, value = 1) => ({
    scoringPeriodId,
    statSourceId,
    appliedTotal,
    stats: { "24": value },
  });
  const boxscore = {
    schedule: [
      {
        matchupPeriodId: 11,
        home: { teamId: 1, rosterForCurrentScoringPeriod: { entries: [player(100, [stat(11, 10, 0, 50)])] } },
        away: { teamId: 2, rosterForCurrentScoringPeriod: { entries: [] } },
      },
      {
        matchupPeriodId: 12,
        home: { teamId: 1, rosterForCurrentScoringPeriod: { entries: [player(100, [stat(12, 20, 0, 60)])] } },
        away: { teamId: 2, rosterForCurrentScoringPeriod: { entries: [] } },
      },
      {
        matchupPeriodId: 13,
        home: { teamId: 1, rosterForCurrentScoringPeriod: { entries: [player(100, [stat(11, 10, 0, 50), stat(12, 20, 0, 60), stat(13, 30, 0, 70), stat(13, 999, 1, 999)])] } },
        away: { teamId: 2, rosterForCurrentScoringPeriod: { entries: [player(200, [stat(13, 5, 0, 7)])] } },
      },
      {
        matchupPeriodId: 14,
        home: { teamId: 1, rosterForCurrentScoringPeriod: { entries: [player(300, [stat(14, 99, 0, 1)])] } },
        away: { teamId: 2, rosterForCurrentScoringPeriod: { entries: [] } },
      },
    ],
  };

  it("ignores players from other matchup periods even when they carry stats for the requested week", () => {
    const stray = {
      schedule: [
        {
          matchupPeriodId: 14,
          home: { teamId: 1, rosterForCurrentScoringPeriod: { entries: [player(400, [stat(13, 8, 0, 9)])] } },
          away: { teamId: 2, rosterForCurrentScoringPeriod: { entries: [] } },
        },
      ],
    };
    expect(statRowsForWeek(stray, 13)).toEqual([]);
  });

  it("returns only rows for the requested week — a multi-week player gives 3 distinct outputs", () => {
    const w11 = statRowsForWeek(boxscore, 11);
    const w12 = statRowsForWeek(boxscore, 12);
    const w13 = statRowsForWeek(boxscore, 13);
    expect(w11).toEqual([{ externalId: "100", stats: { "24": 50 }, appliedTotal: 10 }]);
    expect(w12).toEqual([{ externalId: "100", stats: { "24": 60 }, appliedTotal: 20 }]);
    expect(w13).toEqual([
      { externalId: "100", stats: { "24": 70 }, appliedTotal: 30 },
      { externalId: "200", stats: { "24": 7 }, appliedTotal: 5 },
    ]);
    // statSourceId 1 (projections) and other matchup periods are excluded
    expect(JSON.stringify(w13)).not.toContain("999");
    expect(w13.map((r) => r.externalId)).not.toContain("300");
  });
});

describe("buildTradeRows", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const T0 = Date.UTC(2026, 9, 1);

  const snap = (week: number | null, rosters: Record<number, number[]>) => ({
    week,
    payload: {
      teams: Object.entries(rosters).map(([id, players]) => ({
        id: Number(id),
        roster: { entries: players.map((playerId) => ({ playerId })) },
      })),
    },
  });

  it("attributes a trade to the roster-diff parties, never an UPHOLD voter", () => {
    const transactions = [
      { id: "acc-1", type: "TRADE_ACCEPT", teamId: 2, relatedTransactionId: "R", scoringPeriodId: 5, proposedDate: T0 },
      { id: "u-2", type: "TRADE_UPHOLD", status: "EXECUTED", teamId: 2, relatedTransactionId: "R", scoringPeriodId: 5 },
      { id: "u-6", type: "TRADE_UPHOLD", status: "EXECUTED", teamId: 6, relatedTransactionId: "R", scoringPeriodId: 5 },
      { id: "u-7", type: "TRADE_UPHOLD", status: "EXECUTED", teamId: 7, relatedTransactionId: "R", scoringPeriodId: 5 },
    ];
    const snapshots = [
      snap(4, { 1: [999], 2: [101], 7: [202] }),
      snap(5, { 1: [999], 2: [202], 7: [101] }),
    ];
    const { rows, unmatchedMoves, unusedAccepts } = buildTradeRows(snapshots, { transactions });
    expect(unmatchedMoves).toEqual([]);
    expect(unusedAccepts).toEqual([]);
    expect(rows.map((r) => r.externalId).sort()).toEqual(["R:2", "R:7"]);
    const side2 = rows.find((r) => r.externalId === "R:2");
    const side7 = rows.find((r) => r.externalId === "R:7");
    expect(side2).toMatchObject({
      type: "trade",
      teamExternalId: "2",
      counterpartyExternalId: "7",
      week: 5,
      faabSpent: null,
      occurredAt: new Date(T0).toISOString(),
    });
    expect(side2?.details.trade_id).toBe("R");
    expect(side2?.details.tradeGroupId).toBe("R");
    expect(side2?.details.source).toBe("roster-diff");
    expect(side2?.details.acceptIds).toEqual(["acc-1"]);
    expect(side2?.details.received).toEqual([202]);
    expect(side2?.details.sent).toEqual([101]);
    expect(side2?.details.items).toHaveLength(2);
    expect(side7).toMatchObject({ teamExternalId: "7", counterpartyExternalId: "2", week: 5 });
    expect(side7?.details.received).toEqual([101]);
    expect(side7?.details.sent).toEqual([202]);
    for (const row of rows) {
      expect(row.teamExternalId).not.toBe("6");
      expect(row.counterpartyExternalId).not.toBe("6");
    }
  });

  it("does not turn a waiver pickup into a trade", () => {
    const transactions = [
      {
        id: "w-1", type: "WAIVER", status: "EXECUTED", teamId: 4, scoringPeriodId: 5,
        items: [{ type: "ADD", playerId: 303, toTeamId: 4 }],
      },
    ];
    const snapshots = [snap(4, { 3: [303], 4: [] }), snap(5, { 3: [], 4: [303] })];
    const { rows, unmatchedMoves } = buildTradeRows(snapshots, { transactions });
    expect(rows).toEqual([]);
    expect(unmatchedMoves).toEqual([]);
  });

  it("does not let an ADD in a later week hide a trade move (P2b review)", () => {
    // Player 416 is traded 5 -> 10 in the wk4->5 window; team 10 re-adds him
    // on waivers in week 8. The week-8 ADD must not explain the wk4->5 move.
    const transactions = [
      { id: "acc-t", type: "TRADE_ACCEPT", teamId: 5, relatedTransactionId: "tT", scoringPeriodId: 5, proposedDate: T0 },
      {
        id: "w-later", type: "WAIVER", status: "EXECUTED", teamId: 10, scoringPeriodId: 8,
        items: [{ type: "ADD", playerId: 416, toTeamId: 10 }],
      },
    ];
    const snapshots = [
      snap(4, { 5: [416, 505], 10: [1010] }),
      snap(5, { 5: [1010], 10: [416, 505] }),
    ];
    const { rows, unmatchedMoves } = buildTradeRows(snapshots, { transactions });
    expect(unmatchedMoves).toEqual([]);
    expect(rows.map((r) => r.externalId).sort()).toEqual(["tT:10", "tT:5"]);
    const side10 = rows.find((r) => r.externalId === "tT:10");
    expect(side10?.details.items).toHaveLength(3);
    expect(side10?.details.received).toEqual(expect.arrayContaining([416, 505]));
  });

  it("does not match a candidate whose accepts all come from teams outside the move's pair", () => {
    const transactions = [
      { id: "acc-o", type: "TRADE_ACCEPT", teamId: 3, relatedTransactionId: "tO", scoringPeriodId: 7, proposedDate: T0 },
    ];
    const snapshots = [snap(6, { 1: [111], 8: [888] }), snap(7, { 1: [888], 8: [111] })];
    const { rows, unmatchedMoves, unusedAccepts } = buildTradeRows(snapshots, { transactions });
    expect(rows).toEqual([]);
    expect(unmatchedMoves).toHaveLength(1);
    expect(unmatchedMoves[0]?.teams).toEqual([1, 8]);
    expect(unusedAccepts).toEqual(["tO"]);
  });

  it("skips an item-bearing candidate whose items point at other teams", () => {
    const transactions = [
      {
        id: "acc-a", type: "TRADE_ACCEPT", status: "EXECUTED", teamId: 3,
        relatedTransactionId: "tA", scoringPeriodId: 4, proposedDate: T0,
        items: [{ type: "TRADE", playerId: 555, fromTeamId: 3, toTeamId: 10 }],
      },
      { id: "acc-b", type: "TRADE_ACCEPT", teamId: 7, relatedTransactionId: "tB", scoringPeriodId: 4, proposedDate: T0 },
    ];
    const snapshots = [snap(3, { 3: [301], 7: [701] }), snap(4, { 3: [701], 7: [301] })];
    const { rows, unmatchedMoves, unusedAccepts } = buildTradeRows(snapshots, { transactions });
    expect(unmatchedMoves).toEqual([]);
    expect(unusedAccepts).toEqual(["tA"]);
    expect(rows.map((r) => r.externalId).sort()).toEqual(["tB:3", "tB:7"]);
    expect(rows[0]?.details.transactionId).toBe("tB");
  });

  it("prefers the candidate with the latest accept proposedDate", () => {
    const transactions = [
      { id: "acc-c", type: "TRADE_ACCEPT", teamId: 10, relatedTransactionId: "tC", scoringPeriodId: 4, proposedDate: T0 },
      { id: "acc-d", type: "TRADE_ACCEPT", teamId: 10, relatedTransactionId: "tD", scoringPeriodId: 5, proposedDate: T0 + 9 * DAY_MS },
    ];
    const snapshots = [snap(4, { 5: [505], 10: [1010] }), snap(5, { 5: [1010], 10: [505] })];
    const { rows, unmatchedMoves, unusedAccepts } = buildTradeRows(snapshots, { transactions });
    expect(unmatchedMoves).toEqual([]);
    expect(unusedAccepts).toEqual(["tC"]);
    expect(rows.map((r) => r.externalId).sort()).toEqual(["tD:10", "tD:5"]);
    expect(rows[0]?.week).toBe(5);
    expect(rows[0]?.occurredAt).toBe(new Date(T0 + 9 * DAY_MS).toISOString());
  });

  it("reports a roster move with no accept as unmatched instead of writing a row", () => {
    const snapshots = [snap(6, { 1: [111], 8: [888] }), snap(7, { 1: [888], 8: [111] })];
    const { rows, unmatchedMoves } = buildTradeRows(snapshots, { transactions: [] });
    expect(rows).toEqual([]);
    expect(unmatchedMoves).toHaveLength(1);
    expect(unmatchedMoves[0]).toMatchObject({ fromWeek: 6, toWeek: 7, teams: [1, 8] });
    expect(unmatchedMoves[0]?.items).toHaveLength(2);
  });

  it("lists an accept with no roster move among unusedAccepts", () => {
    const transactions = [
      { id: "acc-x", type: "TRADE_ACCEPT", teamId: 4, relatedTransactionId: "tX", scoringPeriodId: 9, proposedDate: T0 },
    ];
    const snapshots = [snap(8, { 4: [401], 5: [501] }), snap(9, { 4: [401], 5: [501] })];
    const { rows, unmatchedMoves, unusedAccepts } = buildTradeRows(snapshots, { transactions });
    expect(rows).toEqual([]);
    expect(unmatchedMoves).toEqual([]);
    expect(unusedAccepts).toEqual(["tX"]);
  });

  it("treats the week-null latest snapshot as the week after the last numbered one", () => {
    const transactions = [
      { id: "acc-l", type: "TRADE_ACCEPT", teamId: 6, relatedTransactionId: "tL", scoringPeriodId: 15, proposedDate: T0 },
    ];
    const snapshots = [snap(14, { 6: [606], 9: [909] }), snap(null, { 6: [909], 9: [606] })];
    const { rows, unmatchedMoves } = buildTradeRows(snapshots, { transactions });
    expect(unmatchedMoves).toEqual([]);
    expect(rows.map((r) => r.externalId).sort()).toEqual(["tL:6", "tL:9"]);
    expect(rows[0]?.week).toBe(15);
  });
});
