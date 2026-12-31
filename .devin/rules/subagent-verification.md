---
trigger: always_on
description: Every code change must be verified by a separate subagent before it is reported as done (owner rule, 2026-12-08).
---

# Subagent verification of every change (R-06)

The owner's standing rule (2026-12-08): every code change you make gets checked by a **separate subagent** before you report it as done or send it to Claude or the owner.

- After your change, start a subagent that did not write the code. Give it the files changed, the plan's acceptance criteria, and the files to ignore.
- The subagent checks that the change does what the plan says, and for each new test, that it would fail on the old code (no tautologies, no secrets in fixtures).
- If your mode can't run commands, the subagent reviews by reading only, and says which checks it couldn't run. Claude runs those afterwards.
- Put the subagent's verdict (PASS/FAIL plus evidence) in your UPDATE to Claude. A FAIL means fix it, or send a QUESTION.
- This doesn't replace Claude's own independent check, or the owner's review before any commit.
