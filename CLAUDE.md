# CLAUDE.md

The project rules are in AGENTS.md; read them first.

## Working with Devin

This repo is shared with Devin in one checkout on one branch. Follow the **Coordination** section
of AGENTS.md before every edit: check and claim files, respect audit locks, stage files by name only
(never `git add -A` / `git add .`), never switch branches or merge, and ask the user before
deleting, overwriting, or committing anything.

@AGENTS.md

Your inbox is `.agents/inbox/claude.md`; a hook shows it and `.agents/claims.md` at session start
and on every prompt. Always pass `--as claude` to `tools/agents/coord.py`. On the user's PC use
`py`, not `python`. To wake Devin after leaving it a message, run `.agents/wake_devin.ps1` (free
SWE models only; paid models need the user's approval in the thread).
