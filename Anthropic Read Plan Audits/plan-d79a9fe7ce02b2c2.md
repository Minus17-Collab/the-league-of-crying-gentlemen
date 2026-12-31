---
agent: devin-local
session: better-pyramid
created: 2026-08-30T15:03:57Z
---
# Site Upgrade Plan — The League of Crying Gentlemen (verified against codebase)

Reconciles the submitted audit with the actual current state of the repo (Next.js 15 App Router static export, Supabase-backed via `generateStaticParams`, deployed to GitHub Pages) and produces a corrected, sequenced implementation plan.

## How this differs from the submitted audit

The audit was written as a generic best-practice review and gets the priorities right, but several of its factual claims about "current state" don't match this repo. Corrections, verified by reading the code:

| Audit claim | Verified reality |
|---|---|
| "No visible identity system: default link-blue... no accent color, no display typeface" | **False.** `src/app/globals.css` already defines a full "gaslight Victorian" token system (burgundy/gold/charcoal/ivory) and `layout.tsx` loads Cinzel Decorative, Playfair Display, Lora, and Great Vibes. Per your answer, we polish this rather than rebuild it. |
| "No hero moment... small headshot + name link" | **Partially true.** `src/app/page.tsx` already has a bordered/gradient "Reigning Champion" section with photo + name (commit `d2096f1`), but it has no year, no team name, no trophy-case treatment, and no championship banner strip. Needs enhancement, not creation. |
| "Interim build — not yet backed by a database" leaks into every page | **Confirmed**, verbatim, in `src/app/layout.tsx:80`. Also confirmed: the site *is* actually backed by Supabase (`src/lib/data/league.ts` queries it via `src/lib/supabase/public.ts`), so the disclaimer is not just embarrassing, it's inaccurate. |
| Flat JSON data files are the data pipeline | **Outdated per AGENTS.md, but the live code has moved on.** `data/history/*.json` is one-time historical-pull source material (per `ROADMAP.md`); the deployed pages read from Supabase at build time. Any new read paths (recap pages, OG images) should follow the same Supabase-at-build pattern, not read the JSON files directly. |
| Records/luck/formatting bugs (streak `9.00`, no thousands separator, duplicate luck paragraph, no ⓘ disclosure) | **Confirmed**, in `src/app/records/page.tsx`. `fmt()` always does `toFixed(2)` with no per-record-type formatting; the luck section literally repeats itself in a bulleted list (lines 175-184) and a paragraph (185-192) saying the same thing. |
| No per-route metadata, no OG tags, no robots/sitemap | **Confirmed.** Only one static `metadata` export exists, in `layout.tsx`. No `generateMetadata`, no `robots.ts`/`robots.txt`, no `opengraph-image`, anywhere in `src/`. |
| No head-to-head, Hall of Fame, `/draft`, or `/recap` routes | **Confirmed**, not present in `src/app`. |
| No championship badges on manager listings | **Confirmed** — `src/app/managers/page.tsx` and `records/page.tsx` render manager names/links with no trophy indicator, even though `championships` is already computed and displayed as a stat on the manager detail page. |
| Season 2023 invisible / no dedicated page | **Confirmed.** `EXCLUDED_SEASON_YEARS = [2023]` in `src/lib/data/records.ts` correctly excludes it from all-time records, but `/history` lists all seasons generically with no "Founding Season" framing, and there's no distinct treatment. |
| ROADMAP/AGENTS docs say "Supabase project not yet created," "nothing inserted into a database" | **Stale documentation, not current reality.** `supabase/.temp/linked-project.json` exists (a real linked project), and `gh run list` shows the last several "Deploy to GitHub Pages" runs succeeded, meaning the live site is genuinely served from Supabase data today. Not something this plan needs to fix, but worth a one-line doc correction so the next person doesn't get misled by ROADMAP.md the way this audit was. |
| **New finding not in the audit, more urgent than anything in it:** `scripts/sync-espn.mjs` / `.github/workflows/sync.yml` run 3x/week but, per `ROADMAP.md` Phase 2.3's own status note, only check ESPN credentials and log to `sync_runs` — **they do not ingest matchups, rosters, or transactions.** `data/espn-raw/2026/` has only `settings-teams.json`, no `matchup-score.json`. The 2026 season (today is 2026-08-30, close to kickoff) is not being captured at all yet. This is more time-sensitive than the audit's Phase 6 raw-archival ask, because right now there is no pipeline to archive. | Per your answer, this plan pulls "finish real ingestion" ahead of Phase 6's archival/snapshot work. |

Everything else in the audit's assessment (VOE regrade, dual draft grading, luck ratings, streak tracking, toughest-schedule, approximate injury/bye detection with honest labeling, 2023 exclusion from all-time records, consolation-game exclusion, untied co-record-holders) was verified accurate by reading `src/lib/records/engine.ts`, `src/lib/grading/`, and the manager/records pages. **None of that is to be touched except for presentation.**

---

## Decisions locked in (per your answers)

- **Visual identity:** keep the existing Victorian burgundy/gold/charcoal palette and type system. Extend it (spacing/motion/dark-mode tokens) rather than replace it. Do **not** introduce any of the three generic AI-design defaults the audit warns about — moot here since we're not rebuilding the palette, but it also rules out swapping fonts/colors later without a deliberate reason.
- **Sync job:** finishing real ESPN ingestion (ROADMAP Phase 2.2 player identity resolution + Phase 2.3 real upserts) is pulled ahead of and blocks the audit's Phase 6 raw-archival/weekly-snapshot work. There's nothing to archive from a job that doesn't write gameplay data yet.
- **OG images:** static export compatible — generate PNGs at build time with Satori + resvg (`@resvg/resvg-js`), write into `/public/og/` during `pnpm build`'s prerender step or as a `postbuild`/prebuild script step in the GitHub Actions workflow, committed as build output (not committed to git, generated fresh each deploy — confirm this against `deploy.yml`'s existing build step during implementation).
- **Privacy/indexing (Phase 0.6):** default to `noindex, nofollow` sitewide plus a `Disallow: /` `robots.txt`, shipped in Phase 0. This is the lowest-risk default (site stays link-accessible to the league, drops out of search results for members' real names) and is trivially reversible. Flag it explicitly in the PR description so the league can override before/after merge if they'd rather use option B or C from the audit.

---

## Revised phase plan

### Phase 0 — Trust-killers + privacy default (~1–2 hrs)
Files: `src/app/layout.tsx`, new `src/app/robots.ts`, new `src/app/manifest.ts`, per-page `generateMetadata` exports, `public/` icon set.

1. Remove the "Interim build — not yet backed by a database" string from `layout.tsx`'s footer (it's also factually wrong, not just an internal note). Replace with a one-line footer: `League records compiled from ESPN Fantasy Football. Last updated {date}.` Source the date from the most recent successful `sync_runs` row (query via `src/lib/data/league.ts`) so it reflects data freshness — falls back to build time if no `sync_runs` row exists yet.
2. Add `generateMetadata` (or static `metadata` exports) to each route file listed in the audit's table (`/`, `/history`, `/history/[year]`, `/managers`, `/managers/[franchiseId]`, `/records`, `/records/[year]`). Set `metadataBase` in the root layout so relative OG image URLs resolve correctly under static export.
3. Add `src/app/robots.ts` returning `noindex, nofollow` / `Disallow: /`, and note in the PR body that this is a default pending league sign-off.
4. Generate favicon/icon set from `public/league-logo.png` (sharp is already a devDependency) and add `src/app/manifest.ts`.
5. Add global OG/Twitter meta defaults to the root layout per the audit's snippet, pointing at a static `public/og-default.png` (generate once from the existing logo/theme, not per-route yet — per-route comes in Phase 5).
6. One-line correction to `ROADMAP.md`/`RUNBOOK.md` noting Supabase is in fact linked and the site is live, so the stale "not yet created" note stops misleading future readers (not the focus of this plan, just cheap to fix while here).

### Phase 1 — Finish ESPN ingestion (time-sensitive, run in parallel with Phase 0) 
Files: `scripts/sync-espn.mjs`, `src/lib/providers/espn/`, `ROADMAP.md` status notes.

This is `ROADMAP.md` Phase 2.2/2.3, already scoped there — this plan just prioritizes it ahead of the audit's Phase 6:
1. Finish player identity resolution (`players` + `player_external_ids`) so ESPN player IDs map without duplicating rows on re-sync.
2. Wire `scripts/sync-espn.mjs` to actually upsert matchups/rosters/lineups/stat lines for the current week on each scheduled run, writing a `sync_runs` row either way (success/failure), per the existing convention in `RUNBOOK.md`.
3. Verify against a live 2026 week once the season starts: re-running the sync twice must not create duplicate rows (idempotency, matches the Phase 2.2 "done when").
4. Only after this lands: add the audit's Phase 6.1 raw-payload archival (`data/raw/{year}/week-{NN}.json` committed by the Action) and 6.2 weekly volatile-data snapshots (rosters, transactions, standings, injury/bye status at lock time) as an addition to the now-real sync job. 6.4's CI data-integrity checks (team count changes, missing weeks, orphaned manager UUIDs, point-total reconciliation) get added to `ci.yml` or a dedicated `sync.yml` step at the same time.
5. Leave the Phase 6.3 "retire the approximation" work for later — it depends on 6.2 having run for at least one full season, so it can't start yet regardless of engineering effort.

### Phase 2 — Hero + championship banners (~4 hrs)
Files: `src/app/page.tsx`, `src/lib/data/league.ts` (extend `getChampions`/`getManagers` if fields are missing), possibly a new `src/components/ChampionHero.tsx` / `ChampionBanners.tsx`.

1. Extend the existing reigning-champion section (don't rebuild): add the team name and a "20XX CHAMPION" eyebrow, and treat the photo (duotone/gradient scrim in the existing burgundy/gold palette — no new color introduced) rather than the current plain circular crop.
2. Add a championship banner strip below it, one banner per season with a champion, generated from `getChampions()` — already driven by data, just needs a new component and no hardcoded season list.
3. Add a small trophy-count badge (reuse `championships` already computed in `ManagerDetail`) anywhere a manager is listed: `/managers`, `/records` holder cards, home page manager grid. Zero renders nothing, per the audit's spec.
4. Move the self-deprecating welcome paragraph out of the hero flow into a smaller "About this league" block further down `/` (or a new `/about` route) — keep the copy verbatim, just relocate it per your existing voice-preservation constraint.

### Phase 3 — Record cards + methodology disclosure (~1–2 days)
Files: `src/app/records/page.tsx`, `src/app/records/[year]/page.tsx`, `src/lib/records/engine.ts` (read-only, no logic changes), new `src/components/RecordCard.tsx`, `src/components/Disclosure.tsx`.

1. Fix `fmt()` to format by record type instead of a flat `toFixed(2)`: integers for streak/game-count keys (`.includes("streak")`), `+`/`-` signed two-decimal for luck (already partly done via `valueLabel`, consolidate), plain two-decimal with a thousands separator (`toLocaleString`) for point totals — this directly fixes the `9.00` streak bug and the un-separated `23286.18` toughest-schedule value.
2. Extract `RecordCard` as its own component (it already exists inline as a function in `records/page.tsx`) with an explicit `holders[]`-first design — it already handles N holders correctly (`HoldersList` maps over `entry.holders`), so this is a refactor for reuse on `/records/[year]` and Hall of Fame (Phase 4), not a correctness fix.
3. Build a keyboard-accessible `<details>/<summary>`-based `Disclosure` component and use it for: the luck methodology (collapse the duplicate paragraph in lines 169-192 of `records/page.tsx` down to one sentence, move the rest behind the disclosure), the VOE/regrade explanation on manager pages (currently a permanently-visible paragraph at `managers/[franchiseId]/page.tsx:130-138`), and the `data_gaps`/injury-approximation notes.
4. Restyle the Franchise Records "Not available" state (`records/page.tsx:219-223`) as a visually muted empty state distinct from a populated record card, keeping the existing honest copy.
5. Restyle the injury/bye-starts table (if present under Franchise Records) with `<caption>`, `scope="col"`/`scope="row"`, zebra striping, right-aligned numeric column — folds into Phase 6's accessibility pass but cheap to do here while touching the same file.

### Phase 4 — Depth features (2–4 days, can parallelize across files)
New routes: `src/app/head-to-head/page.tsx`, `src/app/hall-of-fame/page.tsx`, `src/app/draft/page.tsx`, `src/app/history/2023/page.tsx` (or generalize `[year]` to render a "Founding Season" banner when `year === 2023`).

1. **Head-to-head matrix** (`/head-to-head`): N×N grid from existing matchup data (already queried for records/standings elsewhere in `src/lib/data`). Decide and state on-page whether 2023 is included (this plan defaults to **include it**, labeled, since it's a games-played record not a scoring comparison — consistent with how the codebase already treats 2023 for non-scoring purposes like manager `seasonsActive`). Color + text together in every cell, never color alone. Add a "Rivalries" block to the manager detail page once the underlying query exists.
2. **Hall of Fame** (`/hall-of-fame`): reuses the `RecordCard`/data from Phase 3, top-3-medal-styled, distinct from the exhaustive `/records`.
3. **Founding Season page**: `/history/2023` gets the explicit "played under different rules, excluded from all-time comparisons" banner and full standings; link to it from `/history` and from the exclusion note already present in `records/page.tsx:108-110`.
4. **`/draft` page**: league-wide best/worst picks by VOE, best drafters by average VOE, biggest reaches/steals, sourced from the same `draft_pick_grades` table `getManagerDetail` already reads for `bestDraftPicks`. Add a "Worst Draft Picks" table to the manager page alongside the existing "Best Draft Picks" (`managers/[franchiseId]/page.tsx:128-171`) — same query, opposite sort.
5. **Season trend chart** on manager pages: no charting library in `package.json` today. Given the static-export/no-server constraint, implement a small inline SVG sparkline/bar component (no new dependency) rather than pulling in a charting library, with an adjacent visually-hidden (`sr-only`) table of the underlying values for screen readers, and a league-average reference line.

### Phase 5 — Shareability (~1 day, after Phase 3's `RecordCard` exists)
1. Per-route OG images via Satori + resvg, generated during the build (new `scripts/generate-og-images.mjs` or a Next `opengraph-image.tsx` convention file per route if compatible with `output: "export"` — verify this against Next 16's static-export support before committing to the approach; fall back to the standalone script if the file-convention route doesn't statically export cleanly). Cover `/managers/[franchiseId]`, `/records` record cards, `/history/[year]`.
2. `/recap/{year}/{week}` auto-generated pages, fully templated from Supabase data (highest scorer, biggest blowout, closest game, unluckiest loss; bench/start-sit recap only if lineup data supports it). This depends on Phase 1's real sync job actually populating weekly data — sequence it after Phase 1, not before.

### Phase 6 — Accessibility pass (~half day, after Phases 2-4 settle)
Covers the audit's Phase 7 verbatim: table semantics (`<caption>`, `scope`), image alt text, WCAG AA contrast check against the *existing* burgundy/gold palette in whatever modes are shipped, visible focus states, `prefers-reduced-motion`, 360px responsive check with a specific head-to-head mobile strategy (sticky first column or per-manager list view), single `<h1>` per page, `<nav>`/`aria-current`.

---

## Suggested sequencing

| Order | Work | Why here |
|---|---|---|
| 1 | Phase 0 (trust-killers + privacy) | Cheapest, highest first-impression fix |
| 1 (parallel) | Phase 1 (finish real ESPN ingestion) | Time-sensitive — every week un-synced during the live season is permanently lost, more urgent than the audit's own Phase 6 archival ask which depends on this existing first |
| 2 | Phase 2 (hero + banners) | Builds on code that already exists; high visual payoff |
| 3 | Phase 3 (record cards, disclosure, formatting fixes) | Fixes confirmed bugs, converts the site's core page |
| 4 | Phase 4 (head-to-head, Hall of Fame, draft page, 2023 page) | Head-to-head is the single highest-engagement item per the audit; everything here is additive and data-driven |
| 5 | Phase 5 (OG images, recaps) | Needs `RecordCard` (Phase 3) and real weekly data (Phase 1) to exist first |
| 6 | Phase 6 (accessibility audit) | Pass once the UI has settled, not before |

## Constraints carried forward unchanged

- Do not touch `lib/scoring/engine.ts` or scoring logic anywhere (AGENTS.md invariant #1).
- Do not change the 2023 all-time-records exclusion, playoff/consolation exclusion, or tie-handling (N-holders-per-record) — Phase 3/4 work must render these correctly, not simplify them.
- No hardcoded seasons/managers/champions — everything continues to render from Supabase queries in `src/lib/data/`.
- Keep the league's voice; relocate, don't sanitize (Phase 2.4).
- Every migration/schema touch (none currently planned, but if Phase 1's ingestion work needs one) stays additive per `AGENTS.md`, goes through `supabase/migrations/`, and is followed by `pnpm db:types`.
- `pnpm typecheck && pnpm lint && pnpm test && pnpm build` must pass before any of this ships, per `AGENTS.md`.

## Additional Backlog (added before Phase 1)

The following items were requested to be tracked in the backlog and may be addressed by the remaining phases or as follow-up work.

### Records

1. **Approximate injury/bye audit:** Confirm whether season-ending injury counts and bye-start counts can be split into two separate, truthful numbers from the stored data. If the current data only supports the existing approximate combined value, keep the approximation and update the disclosure rather than fabricating a split.
2. **"Favorite player" per franchise:** The player with the most lineup appearances on a franchise, including years and weeks on roster and a breakdown of regular-season vs. playoff starts. This is additive to the manager detail page and requires no new scoring logic.
3. **Records page layout reorganization:** On the year-specific records page (`/records/[year]`) and the all-time records page (`/records`), order the sections: All-Time records first, then Regular Season records, then Playoff records. Existing records and tie semantics must remain unchanged; only the presentation order changes.
4. **Records exclusion copy update:** Rephrase the summary paragraph so it states that 2023 was an inaugural season with different scoring before the league moved to standard PPR, and is therefore excluded from all-time records.
5. **New record categories:**
   - Most regular season wins (single season, all-time)
   - Most regular season losses (single season, all-time)
   - Easiest schedule faced (inverse of the existing toughest-schedule record)
   - Best all-time win percentage
   - Best draft class by retro grade (VOE/regrade)

### Draft

1. **Team-specific draft view:** Select a team and see that franchise's picks for a given season.
2. **Team season draft totals:** Within a team-specific view, show a total Draft Night Grade and total regrade for that franchise's class.
3. **Season-wide team grade table:** A table of every team in a season with the same total Draft Night Grade and total regrade columns.

### Managers

1. **Active/retired split:** Group the managers list into active and retired sections, with retired defined as `retired_season` being non-null.
2. **Banner redesign:** Replace the managers table with a grid of individual manager banners.
3. **Golden laurel wreath on current champion's photo:** Add a visual laurel around the reigning champion's manager photo on the home page, plus a future-proofing note that this should move to the next champion when a season concludes.

### Head-to-Head

1. **Active-only default with retired toggle:** The H2H matrix should show active managers by default; add a control to optionally include retired managers.
2. **H2H disclaimer:** Add a note that the matrix does not include the inaugural 2023 season.
3. **Exclude 2023 from H2H data:** `getHeadToHead` should only count games from 2024 onward.

### History / Seasons

1. **Full playoff outcome table:** For each season, show the full playoff finish including the winners consolation ladder (3rd/5th/7th placement games) and the first consolation ladder game (last place vs. second-to-last). If the data does not fully support this, document it and revisit. Add an asterisk beside division winners in the standings.
2. **Bracket redesign:** Render the playoff bracket as a tiered, visually aligned bracket rather than a grid of cards.
3. **Sortable standings tables:** Make the season standings table headers sortable: Team/Manager alphabetical, Record/Points For/Points Against/Playoff Seed numeric.
