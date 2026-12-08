---
plans: P6, P7, P8, P9
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free); Claude subagent validates every test change before it's accepted
status: draft, awaiting owner approval
---

# P6: Type safety (F-19)

1. `eslint.config.mjs`: add rules `@typescript-eslint/no-non-null-assertion: "error"`, `@typescript-eslint/no-explicit-any: "error"`, `@typescript-eslint/consistent-type-assertions: ["error", { assertionStyle: "never" }]`. If the last one is too strict for JSX libraries, scope it to `src/lib/**`.
2. Create `src/lib/env.ts`: a Zod schema for `NEXT_PUBLIC_SUPABASE_URL` (`url()`) and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (`min(20)`). Parse it once and throw a readable error. The 4 Supabase clients import it.
3. Replace each of the 17 `!` and `as` sites (listed in audit F-19) with a guard or a Zod parse. **No behavior change.** Acceptance: the `pnpm build` page output is byte-identical apart from build ids. Diff `out/**/*.html` text.

# P7: Tests that protect what breaks (F-21)

1. **Unit:** the helpers from P1–P3 already come with tests. Add fixtures under `scripts/lib/__fixtures__/`, sliced from a real archived ESPN payload (the artifact from P1 step 5). Strip personal names if the owner asks.
2. **Static-export e2e:**
   - `playwright.static.config.ts`, where `webServer` is `pnpm build && npx serve out -l 4173`.
   - `serve` is a new dev dependency; note why. Alternatively, write a 20-line Node static server in `e2e/serve.mjs` and add no dependency. That's preferred.
   - Specs:
     - `routes.spec.ts`: every nav link, plus the first `managers/[id]`, `history/[year]`, `records/[year]` and `recap/[y]/[w]` from the build output, returns 200, has an `<h1>`, and logs no console errors.
     - `assets.spec.ts`: no 404 responses for any request (catches D-03).
     - `mobile.spec.ts`: at 375×812, `document.documentElement.scrollWidth <= 375` on every route (catches D-01 and D-02), and every nav link is visible or reachable through the menu.
     - `content.spec.ts`: the home champion banner year equals the newest locked season from the DB, read at test start with the anon key.
   - Add `pnpm test:e2e:static` to `ci.yml`.
3. **Data integrity:** `scripts/check-integrity.ts`, run in `sync.yml` after the sync and records steps. It fails the job, which triggers the Discord failure notice, when:
   - any season-week has a matchup count ≠ teams/2
   - a final week has a starter with null points
   - the 2026 transaction count is lower than the previous run's (read the last `sync_runs.message` JSON)
   - a locked season doesn't have exactly 1 championship game
   - any franchise GUID is orphaned
4. **Optional:** `@axe-core/playwright` (a new dependency; note it) in `mobile.spec.ts`, failing on `serious`/`critical` only.

**Validation step (Claude):** after Devin writes the tests, a Claude subagent reviews each test file and:
- confirms the test fails on the pre-fix code (mutation check: revert the fix locally and run it)
- confirms there are no tautological assertions
- confirms the fixtures carry no secrets

# P8: Design (D-01 … D-11)

Every visual task gets **acceptance criteria before any code** (lesson: the laurel wreath took 5 attempts and was reverted). Each task names a screenshot check at 375px and 1280px.

| Task | Acceptance |
|---|---|
| D-01 Mobile nav | At 375px every nav destination is reachable within 1 tap. No JS needed (`<details>`). Touch targets ≥ 44px. `mobile.spec.ts` passes. |
| D-02 Table overflow | H2H, standings and draft tables scroll inside their own container. The page's `scrollWidth` is ≤ the viewport. The first column is sticky. |
| D-03 Photos | No 404s. Photos are resolved from a build-time manifest (`scripts/generate-photo-manifest.mjs`, run in `prebuild`) or from `franchises.photo_path`. **Ask the owner** for the Marcus and Xavier photos. |
| D-04 Name casing | Stored team names are rendered verbatim. Only eyebrow labels use caps. |
| D-05 Top finishers | Labels read "Champion / Runner-up / 3rd place", with the regular-season record muted. |
| D-06 Records intro | One-sentence summary. The rest goes in `Disclosure`. Don't rewrite the league voice. |
| D-07 Managers grid | The champion is included, with a marker. |
| D-08 In-season module | Home shows the current season's standings and this week's matchups ("Live" when `is_final = false`, never "Tie"). Hidden when no unlocked season exists. Data comes from `src/lib/data/league.ts` at build time. |
| D-09 Footer | "Synced <date> · through Week N". |
| D-10 Accessibility | axe has no serious/critical issues. Gold small text ≥ 4.5:1, or it's bumped to a lighter token. |
| D-11 Duplicate 2023 route | `generateStaticParams` in `history/[year]` excludes years with a dedicated page. |

# P9: Docs and owner actions (F-17, F-18)

- Update AGENTS.md (Next 16, `src/lib/...` paths, the auth model marked "future: ROADMAP Phase 4") and the stale ROADMAP and RUNBOOK lines.
- Settle the ESPN cookie expiry: one statement, verified with the owner.
- Run the docs grep (rule R-04).
- Owner: revoke the Supabase access token exposed in the Devin history, and commit migration 13 if Q5 says yes.


## Corrections from the test-plan review (2026-12-08). These OVERRIDE the steps above where they conflict.
1. **P6 `env.ts`:** don't `parse(process.env)`; that defeats Next's build-time inlining of `NEXT_PUBLIC_*`. Write `schema.parse({ NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY })`.
2. **P7 integrity checks:**
   - Restrict the matchup-count rule to `not is_playoff` (byes and consolation brackets).
   - **Add the starter-sum = matchup-score check** (P3 SQL) and "every final matchup has both scores".
   - Check null points on **all** rows (bench and IR feed draft grades).
   - Compare the transaction count against the **max ever seen**, parsed from the P1 `sync_runs.message` JSON contract.
   - Define "orphaned GUID": an ESPN owner GUID with no franchise, or a team whose franchise has no matching GUID.
   - Write each rule as a pure function with a unit test that fires on a bad fixture.
3. **P7 mutation check:** never revert fixes in the shared checkout (AGENTS.md). Copy the repo to a scratch directory, revert there, and run the tests there.
4. **P7 static server:** it must map extensionless URLs to `.html` (`/records` serves `records.html`) and serve `404.html`. The build step needs a long `webServer.timeout` (≥ 300 s) and the Supabase env vars. Keep the Playwright `testDir` (`e2e/`) and the Vitest globs from overlapping.
5. **Make P7's integrity script required, not optional, before week 15.** The sync writes in several steps, and `partial` status plus a post-run integrity check is the safety net.

## Additions from the project-page integrity audit (2026-12-08)

**P6 step 0 (do first; live pages are wrong today): I-02 paging**
- Create `src/lib/data/fetchAllRows.ts`: a generic paged reader using `.range(from, from + 999)` until a short page comes back. Typed, no `any`.
- Use it in `getManagerDetail` (`league.ts:535`, `lineup_entries`), in the all-players query (~950), and for every read of `lineup_entries`, `players`, `draft_picks` or `matchups`.
- Replace long `.in("team_id", ids)` lists with a join through `teams.franchise_id` where possible.
- Acceptance:
  - Unit test: the helper concatenates 3 pages of 1000/1000/250 rows from a fake client.
  - Build check: for franchise `cf36cb26-…` (1,115 lineup rows on 2026-12-08), the manager page's "players rostered" equals `select count(distinct player_id) from lineup_entries le join teams t on t.id=le.team_id where t.franchise_id='cf36cb26-6332-4a65-829d-40f30e2ceeaf'`.
  - This **changes page numbers on purpose**. List the before and after values for the 3 largest franchises in your summary.

**P6 env (I-08):** the Zod schema rejects empty strings (`min(1)`) and non-URLs, so a missing Actions variable fails the build loudly.
