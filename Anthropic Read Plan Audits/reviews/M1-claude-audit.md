# M1: Claude's check of the build and of the Opus audit (2026-12-10)

Everything below was run in `.worktrees/mobile-m1` (branch mobile-m1, base 4748897).

## Commands I ran, and what they showed
- `pnpm typecheck`: passed.
- `pnpm lint`: **failed**, with 1 error: `MobileNav.tsx:12:5 react-hooks/set-state-in-effect`. This confirms Opus F-01.
- `pnpm test`: 8 files failed. All of them are under `.agents/*-staging/`, which reaches this worktree through the `.agents` link. They are not M1 files.
  - With `vitest run --exclude ".agents/**"`: 13 files, 234 tests, all passed.
  - The main checkout's `.agents/` holds the same staging files, so the `.agents/` failures are the same there.
- `pnpm build`: passed.
- `pnpm exec playwright test` (all e2e): 10 passed, 1 skipped (the manager-page fixme).
- New spec run against the old code (4748897, in a throwaway worktree): 7 passed, 1 skipped, 2 failed. The two failures are the menu tests, so they do fail first.
- `AGENTS.md`: `next dev` added 10 lines. I reverted them as the plan says.
- Docs grep for "mobile" (AGENTS.md, ROADMAP.md, RUNBOOK.md, .devin/rules): no hits.

## Screenshots (`.agents/m1-screens/`, from the static `out/` build)
- Overflow at 375px, before and after: 0px on every route except `/managers/9c8b…` (185px both times; that case is fixme'd for M2).
- Header height at 375px: 65px before and 65px after. This confirms Opus F-02: the 64px bar plus a 1px border.
- `before-1280-header.png` and `after-1280-header.png` are byte-identical.
- The full-page 1280 shots differ in 144 pixels, all in rows 2675-2684. That is the footer's "Last updated 2026-12-09" versus "2026-12-10", because the data was synced between the two builds. Nothing on the desktop layout changed.
- `after-375-header-open.png`: the panel sits under the header and spans the full width, with 5 rows and burgundy at 95% opacity.

## My view of the Opus findings
- I agree with all of them. F-01 is real: lint fails.
- F-04 is now largely done by me: the gate, e2e and screenshots above. Opus didn't see the screenshots because they're in `.agents/`.
- Must fix before a PR: F-01.
- Should fix in the same round, all small and in Devin's claimed files: F-03 (return focus to the button on Escape), F-05 (always render the panel, use `hidden`), F-06a/b (stronger closed-state and desktop assertions), F-06c (overflow check with the menu open), F-07 (wrapper `nav aria-label="Main"`).
- F-02: amend the plan to say "64px bar, 65px including the border". No code change.
- Leave for later: F-08 (shared isActive helper) and F-10 (1px border overlap, cosmetic).
