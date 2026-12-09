---
plan: P<n>
audit: <audit id>
executor: Devin, model swe-2-high (free)
findings: F-..
depends_on_plan: <plan or none>
deadline: <date or none>
status: draft, awaiting owner approval
---

# P<n>: <outcome in plain words>

## Context you need (nothing else is assumed)
- <2–5 bullets: what the code does today, with numbers from the DB as of <date>>
- Invariants: <only the ones this plan touches>
- Coordination: check/claim before editing; stage by name; do not commit.

## Files
- Edit: ...
- Create: ...
- Do NOT touch: ...

## Acceptance tests (write first; must fail before the change)
1. <input> -> <expected output>
2. SQL (read-only): <query> -> <expected>

## Steps
1. <small change>. Check: `<command>` -> <expected>
2. ...

## Verification gate
pnpm typecheck && pnpm lint && pnpm test && pnpm build
<docs grep>

## STOP and ask the owner if
- <league-rule question / destructive migration / scoring mismatch / locked season>

## Done when
<tests + gate + summary/UPDATE sent; claims released; nothing committed>
