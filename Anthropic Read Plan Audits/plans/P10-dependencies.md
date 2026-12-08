---
plan: P10
audit: full-audit-2026-12 (I-07 from the project-page integrity audit)
executor: Devin, model swe-2-high (free)
depends_on_plan: none (do not run it at the same time as P1/P2: lockfile churn)
status: draft, awaiting owner approval
---

# P10: Dependency upgrades (Next.js, sharp) and Dependabot triage

## Context
- `pnpm audit` shows 22 production advisories (5 critical), mostly `next@16.3.0`. GitHub shows 47 Dependabot alerts on `main`. Dependabot branches exist for `next-16.4.5`, `zod-4.6.6` and `satori-0.33.5`.
- The site is a static export, so the server-only advisories don't reach the live site. They do run at build time.
- AGENTS.md: "Add a dependency without noting why in the PR body" is banned. Upgrades need a note too.

## Steps
1. Record the baseline: `pnpm audit --prod --json > <scratch>/audit-before.json`, and save the `out/` text of `/`, `/records` and `/h2h` from a build.
2. Upgrade `next` and `eslint-config-next` to the same version (≥ 16.4.5), and `sharp` to ≥ 0.35.5. Run `pnpm install`.
3. Read `node_modules/next/dist/docs/` for breaking changes between 16.3 and the target version (see the note in AGENTS.md). List any that apply.
4. Gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e`.
5. The `out/` text of the 3 pages must be the same (numbers and copy).
6. Run `pnpm audit --prod` again and report the counts before and after.
7. **Don't** take `zod@4` (a breaking API change). `satori` is only used at build time, so take it only if the OG image renders the same.

## STOP and ask if
A page's output changes, or the upgrade needs code changes outside `package.json` and `pnpm-lock.yaml`.
