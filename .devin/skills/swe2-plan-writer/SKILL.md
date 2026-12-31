---
name: swe2-plan-writer
description: Write an execution plan that Devin can carry out reliably on a SWE-2 model (High effort, free tier) in this repo. Use when handing coding work to Devin, when splitting an audit's fix order into mini-plans, or when the owner asks for "a plan for Devin". Claude plans and reviews; SWE-2 executes.
---

# Writing plans for Devin on SWE-2 High

**Split of work:** a stronger model (Claude) does the judgment: what to change, in what order, and how we'll know it's right. SWE-2 does bounded, verifiable edits. Plans fail when they leave judgment to the executor.

## The rules that make plans work here

1. **Make it self-contained.** Repeat the invariants the plan touches (scoring is data, locked seasons, additive migrations, no `!`/`any`, coordination). Don't say "see the audit".
2. **Give exact scope.** List the files to edit, the files to create, and a **Do NOT touch** list. Include line anchors ("~line 660").
3. **Write tests first.** Concrete inputs and expected outputs, with expected numbers taken from the live DB, written down as of a date.
4. **Keep steps small and checkable.** Each step ends with a command and its expected output.
5. **List STOP conditions.** Any league-rule question, any destructive migration, any scoring mismatch, any locked-season write: stop and ask.
6. **End with the verification gate:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, plus a docs grep for stale statements.
7. **Include coordination:** check and claim before editing, stage by name, never commit, release, then send Claude an UPDATE with files changed, probe numbers before and after, and what's left for the owner.
8. **Size it right.** One plan is one session. Long sessions get compacted and lose detail, so split anything bigger into P5a, P5b, and so on.
9. **No open-ended visual work.** Every UI task needs acceptance criteria (sizes, selectors, a screenshot check).
10. **Handle cost.** Wake Devin with `-Model swe-2-high` (free). Paid models only with the owner's approval in the thread.

## Template

Copy `reference/plan-template.md`. A worked example is `Anthropic Read Plan Audits/plans/P1-sync-season-and-playoffs.md`.

## After Devin finishes
- Read the diff yourself. A Devin summary is a claim, not proof.
- Have a subagent validate any test changes: each test fails on the old code, there are no tautologies, the fixtures hold no secrets.
- Report to the owner. The owner commits.
