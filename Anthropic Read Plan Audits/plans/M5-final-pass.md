# M5: Final pass (mobile plan, step 5 of 5)

Owner plan: https://claude.ai/artifact/Fqifyed5mESttCqM1ZukTg, section M5. Worktree `.worktrees/mobile-m5`, base origin/main 5593831.
Executor: Devin SWE-2 High. Claude audits; a blind subagent verifies. Display-only change.

## Audit results (Claude, built `out/` of 5593831, all 75 pages)
- 375 x 900: 74 of 75 pages have 0px horizontal overflow and no standalone control under 40px. The one failure is **/history/2023: 210px overflow**. Its "Final Standings" `<table>` (src/app/history/2023/page.tsx ~line 42) is not inside a scroll box, so the whole page slides sideways.
- 768 x 900: all 75 pages have 0px overflow.
- Docs: `git grep -i -E "mobile|phone|responsive|small screen" AGENTS.md ROADMAP.md RUNBOOK.md README.md .devin/rules` finds nothing, so no doc says mobile is unsupported. No doc change is needed for that.

## Change (only these files)
1. `src/app/history/2023/page.tsx`: wrap the Final Standings `<table>` in the existing `ScrollTable` component (`@/components/ScrollTable`), the same way `src/components/SortableStandings.tsx` does:
   - `<ScrollTable fade fadeFromClassName="from-charcoal-800" wrapperClassName="-mx-6" className="max-w-full px-6">`. Check the page's background colour: if the section sits on charcoal-800 keep that, otherwise use the matching `from-` colour.
   - On the table, change `overflow-hidden` to `overflow-clip` (so a sticky cell can stick) and add `min-w-[44rem]`, as SortableStandings does. The table already has `w-full`, so at 768px and up its width is unchanged as long as the container is wider than 44rem. Verify that is the case; if the container is narrower at 768px, use a smaller min width that still fits at 768px.
   - Make the Team column sticky below md only, exactly like SortableStandings: on the Team `<th>`: `sticky -left-6 z-10 bg-charcoal-600 md:static md:bg-transparent`; on each Team `<td>`: `sticky -left-6 z-10 bg-charcoal-700 md:static md:bg-transparent`.
   - Do not change any other class. Desktop (1280px and 768px) must stay pixel-identical.
2. `e2e/mobile.spec.ts`: add `/history/2023` to the list of routes in the existing "no horizontal overflow on …" loop (the 375px describe). Keep the status-200 check that loop already has. This test must fail on main and pass after.

## Hard rules
No `!`, `any` or casts. No new dependencies. Do not touch scripts/, supabase/, src/lib/, playwright.config.ts. Claim both files with coord.py first. Never commit, stage, delete or switch branches. You can run only `py tools/agents/coord.py`; Claude runs all checks.

## Accept
- At 375px, /history/2023 has 0px page overflow, the standings scroll inside their box with a right-edge fade, and the Team column stays in view while scrolled.
- All 75 pages: 0px overflow at 375 and 768, no standalone control under 40px at 375.
- Desktop 1280px and 768px screenshots of /history/2023 are pixel-identical to main, and so are /, /history/2025, /h2h, /draft, /hall-of-fame and one manager page at 1280.
- Gate and full e2e pass.

## When done
`py tools/agents/coord.py send --as devin --to claude --type UPDATE --subject "M5 built" --what "<files changed>" --ask "Run checks" --by "No deadline"`. Then: `py tools/agents/coord.py handover --as devin --to claude src/app/history/2023/page.tsx e2e/mobile.spec.ts`
