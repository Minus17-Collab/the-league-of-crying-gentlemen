---
trigger: always_on
description: Coordination with Claude Code in a shared checkout. Overrides git add -A and any conflicting step in other rules.
---

# Agent coordination (always on)

You share this checkout and branch with Claude Code. Full rules: the "Coordination" section of
AGENTS.md. **This rule overrides any other rule or workflow step that says `git add -A`,
`git add .`, `git add -u` or `git commit -a`.**

- Ask the user before deleting, overwriting, or committing anything. Do not switch branches. The user does all merges.
- Stage files **by name only**: `git add path/a path/b`. Never `git add -A`, `git add .`, `git add -u`, `git commit -a`.
- At the start of a task and whenever the user says "check your inbox": `py tools/agents/coord.py inbox --as devin` and `py tools/agents/coord.py status`. Handle BLOCKER first; mark handled messages with `coord.py done --as devin <id>` (never delete them).
- Before editing a file: `py tools/agents/coord.py check --as devin <files>`. If it fails, the file is Claude's: send a REQUEST or BLOCKER instead of editing. Otherwise `coord.py claim --as devin <files>`, and `coord.py release --as devin <files>` when finished.
- Audit locks: one owner owns the scope files through review and fix phases. No tests or builds inside a locked audit unless the user asks. The owner unlocks (`coord.py unlock`) once finished findings have no pending dependents; ask the user only if a dependency is unclear. Every finding has a "Depends on" field; fix order is separate from review order; fixes depend on each other only when they change the same behavior; mark unlock points on fix-order phases.
- Messages (`coord.py send --as devin --to claude --type TYPE ...`): heading plus What, Ask, By when, Reply to. Types: REVIEW, UPDATE (required for every claim, release, unlock; the CLI sends it), REQUEST, QUESTION, BLOCKER. Replies go in Claude's inbox with `--re <id>`.
- Claude cannot be woken by you. After leaving a message, tell the user so they can tell Claude to check its inbox. (Claude can wake you through .agents/wake_devin.ps1.)
