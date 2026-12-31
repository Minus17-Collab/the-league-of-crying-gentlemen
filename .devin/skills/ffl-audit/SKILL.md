---
name: ffl-audit
description: Run an integrity and design audit of the fantasy league site and turn it into a dependency-ordered fix plan. Use when the owner asks for an audit, review, health check or "what's broken", before a season locks, or after a big batch of changes. Produces findings in the AGENTS.md audit format plus mini-plans an executor agent can run.
---

# FFL audit

## 1. Set up (shared checkout with Devin)
- `py tools/agents/coord.py status`, then `lock --as <you> <audit-id> --scope <paths> --note "read-only audit"`.
- **No tests or builds inside a locked scope unless the owner asks.** Run the baseline (install, typecheck, lint, test, build, e2e) only when asked or before taking the lock.

## 2. Gather evidence (read-only)
Work from highest to lowest risk, following the AGENTS.md priorities:
1. **Scoring and data writes:** `scripts/sync-espn.*`, `compute-*`, `backfill-*`. Use the `ffl-sync-safety` checklist as the review lens.
2. **Live data probes:** run `../ffl-sync-safety/reference/probe-queries.sql` through the Supabase MCP `execute_sql` (SELECT only). Numbers beat reading code. Every finding should cite one when possible.
3. **Schema:** migrations vs invariants (locks enforced? natural keys? CHECKs? RLS default deny?) plus `get_advisors`.
4. **Duplication:** is there more than one implementation of scoring, records, grading or provider mapping? Do the tests cover the copy production runs?
5. **Types and lint:** grep for `!`, ` as `, `any`, and `@ts-` in `src/`. Check whether `.mjs` scripts are outside `tsc`.
6. **Design:** open the live site in the browser at 1280px and 375px. Check nav reachability, `scrollWidth` vs viewport, console and 404 errors, `h1` count, alt text, and contrast. See `reference/design-checklist.md`.
7. **History:** read prior plans and `.devin/` notes. Mark each item DONE / PARTIAL / NOT DONE with evidence. Look for exposed secrets in agent transcripts, and report them without copying them.

## 3. Write findings
Use `reference/finding-template.md`. One behavior per finding. `Depends on` only when two fixes change the **same behavior**. Severity: CRITICAL (wrong or lost data soon), HIGH, MEDIUM, LOW. Put deadlines on anything tied to the NFL calendar. The playoffs are weeks 15–17, and week 17 is in January.

## 4. Fix order and plans
- Group into phases by behavior and file collisions. Mark unlock points.
- Write one self-contained mini-plan per phase with the `swe2-plan-writer` skill.
- Have a subagent review every plan's test section (does each test fail before the fix and pass after?).

## 5. Report
The report goes in `Anthropic Read Plan Audits/<date>-<name>.md` with its plans in `plans/`, uncommitted. List the owner questions at the end. Never guess league rules; ask.

Example of a finished audit: `Anthropic Read Plan Audits/2026-12-full-audit.md`.
