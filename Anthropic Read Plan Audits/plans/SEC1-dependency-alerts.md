---
plan: SEC1, clear the 30 open Dependabot alerts
author: Claude (planner/auditor)
executor: Devin, model swe-2-high (free). One session.
auditor: Claude, plus an independent subagent
supersedes: the leftover part of P10 (P10 took next + sharp in PR 23; vitest, zod, satori and the transitive packages were left open)
depends_on_plan: none, but run it AFTER the home page H1 branch and motion PR 44 merge (both are in flight; this plan rewrites pnpm-lock.yaml)
deadline: none
status: APPROVED by owner 2026-12-14 (H1 and PR 44 already merged)
---

# SEC1: Clear the 30 open Dependabot alerts

## Context you need (nothing else is assumed)
- GitHub shows 30 open Dependabot alerts on `main` (checked 2026-12-14, main @ 22d6593): 5 critical, 9 high, 15 moderate, 1 low.
  `pnpm audit` on the same commit reports 4 critical, 11 high, 16 moderate, 1 low.
- They come from 4 direct packages and a handful of transitive ones:

  | Package | Now | Target | Alerts it clears | Why it's here |
  |---|---|---|---|---|
  | vitest | 2.1.9 | 4.1.12 | 2 critical (Vitest UI), path traversal, mock injection; also pulls new tinypool (2 critical), vite (8 alerts), esbuild | test runner, dev only |
  | @vitejs/plugin-react | 4.7.0 | 6.3.1 | none directly; it must match the newer vite that vitest 4 brings | vitest.config.ts |
  | zod | 3.25.76 | 4.6.7 | 2 high (memory exhaustion) | runtime: `src/lib/env.ts`, `src/lib/grading/seasonPoints.ts`, `src/lib/providers/espn/schemas.ts` |
  | satori | 0.33.3 | 0.33.5 | 2 moderate (SVG escaping) | OG image script, build only |
  | cross-spawn, js-yaml, source-map-js, minimatch, brace-expansion, ws | old patch levels | in-range updates | 2 critical + the rest | under eslint, next/postcss, jsdom |
  | fflate (under satori) | 0.7.3 | 0.7.5 via override | 1 moderate (`pnpm audit` only) | satori pins 0.7.3 exactly |

- **Claude already rehearsed this exact upgrade in a scratch clone on 2026-12-14.** Result: `pnpm audit` → "No known vulnerabilities found"; typecheck, lint, 386/386 tests and `pnpm build` all pass; the text of all 76 built pages is identical to main; `public/og/default.png` regenerates byte-identical. The only code change needed was 3 lines in `src/lib/env.ts`. Follow the steps below exactly and you should land on the same result. If you don't, STOP.
- **Do not** take majors beyond the targets above (vitest 5, vite pinning, eslint 10, satori 0.65, next 16.5, jsdom 31). They are not needed to clear any alert.
- Invariants: TypeScript strict, no `!` and no `any` (lint bans both). Nothing writes to Supabase. No migrations. Static export.
- AGENTS.md bans adding or upgrading a dependency without noting why in the PR body. Your UPDATE must include the table above with the final versions.
- Coordination: `py tools/agents/coord.py check --as devin <files>` then `claim` before editing. Stage files **by name**. **Do not commit.** The owner reviews the diff first.

## Files
- Edit: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `src/lib/env.ts`
- Create: none
- Do NOT touch: anything else. In particular `vitest.config.ts`, `src/lib/providers/espn/schemas.ts`, `src/lib/grading/seasonPoints.ts`, any test file, `scripts/`, `.github/`. (`.passthrough()` and `z.string().url()` are deprecated in zod 4 but still work; leave them.)

## Acceptance tests
No new tests. The existing suite already covers the one behavior that changes:
`src/lib/env.test.ts` ~line 34 expects `NEXT_PUBLIC_SUPABASE_URL is not set` when the variable is missing. It must still pass after the zod 4 change. Test count must stay **386**.

## Steps
1. Start from fresh `main` (after H1 and PR 44 merged). Record the baseline:
   `pnpm install --frozen-lockfile && pnpm audit > <scratch>/audit-before.txt; pnpm test 2>&1 | Select-String "Tests "`
   → audit shows critical/high/moderate/low counts (expect about 4/11/16/1); tests `386 passed`. If the test count differs, write the new number down and use it below.
2. Build main once and keep the output for comparison: `pnpm build` then copy `out/` to `<scratch>/out-before/`.
3. Direct upgrades, in one command:
   `pnpm add -D vitest@4.1.12 @vitejs/plugin-react@6.3.1 satori@0.33.5`
   then `pnpm add zod@^4.6.7`
   Check: `package.json` now has `"vitest": "4.1.12"` (or `^4.1.12`), `"@vitejs/plugin-react": "6.3.1"`, `"satori": "0.33.5"`, `"zod": "^4.6.7"`. Keep `satori` pinned exactly (no `^`), as it was.
4. Fix zod 4's removed option in `src/lib/env.ts` (3 places, ~lines 18, 22, 46): replace `{ required_error: "` with `{ error: "` and change nothing else on those lines.
   Check: `pnpm typecheck` → passes. `Select-String required_error -Path src -Recurse` → no matches.
5. Transitive updates inside existing ranges (this changes only the lockfile):
   `pnpm update --depth Infinity cross-spawn js-yaml source-map-js minimatch brace-expansion ws fflate typescript-eslint @typescript-eslint/typescript-estree @typescript-eslint/parser @typescript-eslint/eslint-plugin @typescript-eslint/utils @typescript-eslint/type-utils`
   Check: `git diff package.json` shows only the 4 lines from step 3. If this command rewrote any other line of `package.json`, revert those lines by hand and run `pnpm install`.
6. Add an override for fflate (satori 0.33.5 pins the vulnerable 0.7.3). Append to `pnpm-workspace.yaml`:
   ```yaml
   overrides:
     fflate@0.7.3: 0.7.5
   ```
   then `pnpm install`.
   Check: `pnpm audit` → `No known vulnerabilities found`. If anything is still listed, STOP and report the package and its path (`pnpm why <pkg>`).
7. OG image: `node scripts/generate-og.mjs` → `Generated public/og/default.png`, then `git status --short public/` → empty (the PNG is byte-identical). A `z-index is currently not supported` line is normal.
8. Gate (below). Vitest 4 prints a warning about `configLoader: 'native'` and ESM in `vitest.config.ts`. That is expected and harmless; do not edit the config to silence it.
9. Compare pages: build again, then for every `.html` in `out/`, strip tags and compare the text with `<scratch>/out-before/`. Expect the same 76 files and no text differences. (Hashed `_next/` asset names will differ; ignore those.)
10. Draft-grade script uses zod at runtime: `node --env-file=.env.local scripts/compute-draft-grades.mjs --dry-run --year 2026` → runs to the end with no zod error. It is a dry run and writes nothing. Do not run it without `--dry-run`.

## Verification gate
```
pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e
```
Expect: types generated, 0 lint warnings, `386 passed`, build exits 0, e2e passes.
Docs grep (R-04): `grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15\|vitest 2\|zod 3\|required_error" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`. As of 2026-12-14 none of these docs name a vitest or zod version, so expect no new hits caused by this change.

## STOP and ask the owner if
- `pnpm audit` still lists anything after step 6.
- Any test fails, or the test count changes.
- Any built page's text differs from main, or the OG PNG changes.
- Any file outside the 4 in "Edit" needs a change.
- A step needs a version other than the targets above.

## Done when
`pnpm audit` is clean, the gate is green, the page text and OG image match main, claims are released, and Claude has an UPDATE with: the version table (final versions), audit counts before and after, the test count, the page-compare result and the dry-run tail. Nothing committed.

## After merge (Claude does this, owner approves)
- Close Dependabot PRs 9 (vitest 4.1.11), 18 (zod 4.6.6), 20 (satori 0.33.5) and 21 (next 16.4.5, already superseded by 16.4.6 on main). Dependabot will also close them on its own once main no longer needs them.
- Check GitHub's Security tab shows 0 open alerts.
