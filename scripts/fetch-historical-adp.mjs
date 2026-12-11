// One-off pull of historical preseason ADP (Average Draft Position) from
// Fantasy Football Calculator's public REST API, to support Draft Night
// Grade in scripts/compute-draft-grades.mjs (see ROADMAP.md 3.5.2).
//
// This league scores 1 pt/reception every season (confirmed full PPR from
// data/history/scoring-by-season.json), so we always pull the "ppr" format.
//
// Known limitation (logged to `data_gaps` by compute-draft-grades.mjs, not
// here): this is public aggregated mock/real draft data from FFC's whole
// user base, not this specific league's own draft conditions, team count,
// or exact draft date. The `teams` query parameter does not appear to
// change FFC's returned ADP values (verified empirically: identical `adp`
// values returned for teams=8/10/12 for the same year) — ADP there is an
// overall draft-order rank, not team-count-relative — so we request the
// documented default (12) for clarity and don't rely on it changing
// anything.
//
// 2026 caveat (P4c): FFC's 2026 window is 2026-09-08..09-15 with 733
// drafts, while this league drafted 2026-08-29 — the 2026 ADP is ~10 days
// after our draft and partly after week-1 kickoff, so Draft Night grades
// for 2026 are less comparable than 2023–2025, whose windows ended ~Sep 1.
// The 2026 file therefore also records `leagueDraftDate` (read from ESPN
// mSettings.settings.draftSettings.date at fetch time, needs the ESPN
// env vars) so compute-draft-grades.mjs can say so in data_gaps. Earlier
// years' files are unchanged — no leagueDraftDate, no gap note.
//
// Re-runs (P4c review): a year whose data/history/adp-<year>.json already
// exists is skipped — ADP files are snapshots, and a blind re-pull would
// lose `leagueDraftDate` when ESPN credentials aren't set. Pass --force
// to re-fetch anyway; a forced re-fetch without a fresh ESPN draft-date
// keeps the saved `leagueDraftDate`.
//
// Run with:
//   node scripts/fetch-historical-adp.mjs
//   node --env-file=.env.local scripts/fetch-historical-adp.mjs
//       (env file needed for the 2026 ESPN draft-date lookup)
//   node scripts/fetch-historical-adp.mjs --force
//       (re-fetch years whose file already exists — skipped by default)

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const YEARS = [2023, 2024, 2025, 2026];
const ESPN_BASE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";
const LEAGUE_ID = process.env.ESPN_LEAGUE_ID ?? "771894515";

// --force re-fetches years whose adp-<year>.json already exists; without
// it, existing files are skipped so a routine re-run can't clobber a
// saved snapshot (or drop its leagueDraftDate when ESPN env is missing).
const FORCE = process.argv.includes("--force");

function log(...args) {
  console.log("[fetch-historical-adp]", ...args);
}

async function fetchAdp(year) {
  const url = `https://fantasyfootballcalculator.com/api/v1/adp/ppr?teams=12&year=${year}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${year}: HTTP ${res.status}`);
  }
  return res.json();
}

// This league's own draft date, ms epoch from ESPN
// mSettings.settings.draftSettings.date — only fetched for the year(s)
// whose ADP window may postdate the draft (2026). Same
// current-endpoint-then-leagueHistory fallback as sync-espn.mjs.
async function fetchLeagueDraftDate(year) {
  const headers = {};
  if (process.env.ESPN_SWID && process.env.ESPN_S2) {
    headers.Cookie = `SWID=${process.env.ESPN_SWID}; espn_s2=${process.env.ESPN_S2}`;
  }
  const urls = [
    `${ESPN_BASE_URL}/seasons/${year}/segments/0/leagues/${LEAGUE_ID}?view=mSettings`,
    `${ESPN_BASE_URL}/leagueHistory/${LEAGUE_ID}?seasonId=${year}&view=mSettings`,
  ];
  let res = await fetch(urls[0], { headers });
  if (!res.ok) res = await fetch(urls[1], { headers });
  if (!res.ok) {
    throw new Error(`ESPN mSettings fetch failed: ${res.status} ${res.statusText}`);
  }
  const raw = await res.json();
  const league = Array.isArray(raw) ? raw[0] : raw;
  return league?.settings?.draftSettings?.date ?? null;
}

async function run() {
  mkdirSync(join(ROOT, "data/history"), { recursive: true });

  for (const year of YEARS) {
    const outPath = join(ROOT, `data/history/adp-${year}.json`);

    // Skip years already pulled. --force still reads the old file first
    // so fields a fresh fetch can't reproduce (leagueDraftDate without
    // ESPN credentials) survive the overwrite.
    let existing = null;
    if (existsSync(outPath)) {
      if (!FORCE) {
        log(`${year}: ${outPath} already exists — skipping (pass --force to re-fetch)`);
        continue;
      }
      try {
        existing = JSON.parse(readFileSync(outPath, "utf8"));
      } catch {
        log(`${year}: existing file is unreadable — re-fetching without preserving it`);
      }
    }

    log(`fetching ${year}...`);
    const json = await fetchAdp(year);
    const players = (json.players ?? []).map((p) => ({
      name: p.name,
      position: p.position,
      team: p.team,
      adp: p.adp,
      timesDrafted: p.times_drafted,
    }));

    const out = {
      year,
      source: "fantasyfootballcalculator.com/api/v1/adp/ppr",
      fetchedAt: new Date().toISOString(),
      meta: json.meta ?? null,
      players,
    };

    // P4c: 2026's ADP window closed after this league's draft — record
    // the draft date so compute-draft-grades can note the comparability
    // gap. Best-effort: without ESPN credentials the file is still
    // written, just without the field (compute side then changes nothing).
    if (year === 2026) {
      try {
        const draftMs = await fetchLeagueDraftDate(year);
        if (draftMs != null) {
          out.leagueDraftDate = new Date(draftMs).toISOString();
          log(year, "leagueDraftDate:", out.leagueDraftDate);
        } else {
          log(`${year}: ESPN mSettings had no settings.draftSettings.date — leagueDraftDate omitted`);
        }
      } catch (err) {
        log(`${year}: could not read league draft date from ESPN (${err.message}) — leagueDraftDate omitted`);
      }
    }

    // A --force re-fetch that couldn't reproduce leagueDraftDate keeps
    // the value the saved file already carried rather than dropping it.
    if (out.leagueDraftDate == null && existing?.leagueDraftDate != null) {
      out.leagueDraftDate = existing.leagueDraftDate;
      log(`${year}: kept existing leagueDraftDate ${out.leagueDraftDate}`);
    }

    writeFileSync(outPath, JSON.stringify(out, null, 2));
    log(year, "players:", players.length, "->", outPath);

    await new Promise((r) => setTimeout(r, 200));
  }

  log("done");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
