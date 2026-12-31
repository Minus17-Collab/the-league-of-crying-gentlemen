---
trigger: always_on
description: Verification gate, docs-in-same-change, evidence for claims, acceptance criteria before visual work.
---

# Verification, docs and visual work (R-04, R-05)

- **R-04: Docs are part of the fix.** After any behavior change, grep the docs for statements it makes false, and fix them in the same change:
  ```
  grep -rn "not yet implemented\|UNVERIFIED\|TODO\|Next.js 15" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules
  ```
  5 of 6 past defects in `.devin/fix-log.md` were docs left behind by code fixes.
- **The gate is not optional:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build`. Report the real output.
- **Claims need evidence.** Say you verified something only if you ran the command, the query or the screenshot in this session. A Devin or subagent summary is a claim until you've checked the diff or data.
- **R-05: Visual work needs acceptance criteria first:** sizes, selectors, and the screenshot check at 375px and 1280px. No open-ended "make it look better" iterations. The laurel wreath took 5 commits and was reverted.
- Test changes are validated by a separate reviewer (a subagent): each test fails on the old code, there are no tautologies, the fixtures hold no secrets.
