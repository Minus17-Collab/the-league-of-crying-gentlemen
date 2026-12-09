---
plan: P5
audit: full-audit-2026-12
executor: Devin, model swe-2-high (free); split into mini-plans P5a–P5e, one per session
findings: F-05, then F-11, F-20
depends_on_plan: P1–P3 merged (avoid rewriting a file mid-fix)
status: ready after P1–P3 (Q6 decided 2026-12-08: Node built-in strip-types, no tsx)
---

# P5: One implementation per algorithm. Production scripts import the tested TS modules.

**Why:** today the 79 unit tests check `src/lib/**` and production runs hand-mirrored `.mjs` copies (`compute-records.mjs`, `compute-draft-grades.mjs`, `validate-scoring.mjs`, `sync-espn.mjs`). A fix in one copy silently diverges from the other.

**Runner:** `node --experimental-strip-types scripts/x.ts`. Node ≥ 22.13 is already required, so this adds no dependency. Constraints of strip-types:
- No TS `enum` or `namespace`, and no parameter properties.
- Imports need explicit `.ts` extensions.
- `@/` aliases don't resolve, so use relative imports in any module the scripts import.
- Set `"allowImportingTsExtensions": true` in `tsconfig.json`; it's compatible with `noEmit`.

If Q6 says `tsx`, add it as a devDependency and note why in the PR body.

## Mini-plans (each one: check/claim → tests first → change → gate → release → UPDATE; no commit)

- **P5a, provider entry point:**
  - Create `src/lib/providers/node.ts`, a factory without `import "server-only"` (keep `index.ts` for Next).
  - Make sure everything under `src/lib/providers/espn/*` uses relative `.ts` imports.
  - Acceptance: `node --experimental-strip-types -e "import('./src/lib/providers/node.ts').then(m=>console.log(typeof m.getStatProvider))"` prints `function`.
- **P5b, validate-scoring:**
  - Port to `scripts/validate-scoring.ts` importing `computePoints`, and delete the inline copy.
  - Acceptance: the output is identical to the old script for 2024 and 2025 (100% match lines).
- **P5c, compute-records:**
  - Port it, importing `src/lib/records/engine.ts`, and delete the mirror.
  - Acceptance: export `record_results` before and after on a Supabase branch. The rows must be identical except `computed_at`.
- **P5d, compute-draft-grades:**
  - Port it, importing `src/lib/grading/draftGrades.ts`.
  - Acceptance: `draft_pick_grades` is identical for 2023–2025.
- **P5e, sync-espn:**
  - Port it to use `getStatProvider()` from `node.ts`. Move the stat, slot and position maps and the `proTeamId → abbreviation` map (F-11) into `src/lib/providers/espn/mappings.ts`.
  - Zod-validate payloads with `schemas.ts`.
  - Repair the 406 numeric `players.nfl_team` rows with a one-off, dry-run-first script.
  - Acceptance: a dry run gives the same counts as P1's dry run.
- **Finish:**
  - Update the `sync.yml` and `package.json` commands.
  - Add ESLint `no-restricted-imports` for `@/lib/providers/espn*` outside `src/lib/providers/**` (F-20).
  - Delete the `.mjs` originals only after the owner approves the deletion.

## STOP and ask if

Any before/after comparison differs. A difference means the mirrors had already drifted, so report which copy was right before choosing.


## Corrections from the test-plan review (2026-12-08). These OVERRIDE the steps above where they conflict.
1. **`server-only`:** run the scripts with `node --conditions=react-server --experimental-strip-types`. That condition resolves `server-only` to an empty module, so `providers/node.ts` isn't needed. Verified: `scoring/engine.ts` and `records/engine.ts` already load under strip-types.
2. **Imports:** `providers/index.ts`, `espn/index.ts` and `espn/normalize.ts` use extensionless imports. Add `.ts` extensions, and set `allowImportingTsExtensions` + `erasableSyntaxOnly` in `tsconfig.json` so `tsc` rejects non-strippable syntax.
3. **F-11 is in two places:** `src/lib/providers/espn/normalize.ts:~175` also writes the numeric `proTeamId` into `nflTeam`. Fix the provider, not just the script.
4. **Retry:** `providers/espn/client.ts` has no retry/backoff. Port `fetchWithRetry` before the sync switches to it, or the Sep 14/Dec 6 gateway timeouts come back as failures.
5. **Diff the stat maps first:** compare `ESPN_STAT_ID_TO_KEY` in `sync-espn.mjs` against `mappings.ts`. Report every difference to the owner **before** deleting either copy (scoring-relevant).
6. **Comparisons:** use a local Supabase with a data dump, or JSON `--out` diffs. Supabase branches have no prod data.


## Corrections from the Devin Opus review (2026-12-08). These OVERRIDE earlier steps where they conflict.
1. **P5c first ports** `careerRecords`, `bestWinPercentage` and `easiestScheduleAllTime` (`compute-records.mjs:250-280`, production-only, M-09) into `src/lib/records/engine.ts` with tests. Move `games >= 14` into data (F-15).
2. **P5d:** freeze the set of locked seasons used in the before/after comparison, so a 2026 lock in between doesn't break it (M-03).
3. **tsconfig:** add `verbatimModuleSyntax: true`. Strip-types needs `import type` for type-only imports. Check that TypeScript is 5.8 or later before `erasableSyntaxOnly`; STOP if it isn't.
4. **P5e:** add a replay-from-archive mode, and compare old vs new against the **same** payload. Live dry-run counts aren't deterministic.
5. **Add the transaction-type divergence** between `sync-espn.mjs` and `normalize.ts:135-140` (M-04) to the diff list.


## Owner decision (2026-12-08): Q6 = built-in `node --experimental-strip-types` (with `--conditions=react-server`). Do not add `tsx`.

