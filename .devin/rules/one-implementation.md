---
trigger: glob
globs: scripts/**, src/lib/**
description: One implementation per algorithm; scripts import src/lib modules, never mirror them.
---

# One implementation per algorithm (R-03)

- Scoring (`computePoints`), records, draft grading and ESPN mappings each have exactly one implementation, under `src/lib/**`, covered by unit tests.
- Scripts must **import** that implementation (run them as `.ts` with `node --experimental-strip-types`). Never paste a "mirror" or an "inline copy, kept in sync manually".
- ESPN-specific ids, maps and quirks live only in `src/lib/providers/espn/`. Scripts reach them through the provider factory.
- If you find an existing mirror, don't edit just one copy. Flag it and follow plan P5.

Why: the 79 passing unit tests covered TS modules production never ran. Production ran hand-mirrored `.mjs` copies, so a fix in one copy could silently diverge from the other.
