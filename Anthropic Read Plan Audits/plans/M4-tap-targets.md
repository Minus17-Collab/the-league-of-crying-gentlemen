# M4: Tap targets (mobile plan, step 4 of 5)

Owner plan: https://claude.ai/artifact/Fqifyed5mESttCqM1ZukTg, section M4. Worktree `.worktrees/mobile-m4`, base origin/main 5fe6854.
Executor: Devin SWE-2 High. Claude audits; a blind subagent verifies. Display-only change.

## Goal
Below 768px, every standalone button, link, select and summary is at least 40px tall, so it is easy to tap. At 768px and up, nothing changes, pixel for pixel.

## Hard rules
- Use only Tailwind `max-md:` classes for the new sizing, e.g. `max-md:inline-flex max-md:min-h-10 max-md:items-center`. **Do not change or remove any existing class.** That way desktop (≥768px) renders exactly as before. If an element is already `flex`/`inline-flex`, `max-md:min-h-10` alone may do.
- Do not use padding changes that apply at md+. No `!`, `any` or casts. No new dependencies.
- Only edit the files listed below. Do not touch scripts/, supabase/, src/lib/, playwright.config.ts.
- Claim the files with coord.py first. Never commit, stage, delete or switch branches.

## Measured today (375 x 812, built `out/`, main 5fe6854)
Height of each target (px) and where it is:

| Target | Height | File |
|---|---|---|
| "See top 5" / "Hide top 5" toggle buttons (28 on Hall of Fame) | 16 | src/components/RecordCard.tsx ~line 237 |
| Hall of Fame "Record categories" jump pills (10) and "YYYY records →" pills (2) | 34 | src/app/hall-of-fame/page.tsx ~lines 180-200 |
| Draft year tabs (4) and Draft view buttons (3) | 34 | src/components/DraftBoardTabs.tsx ~lines 90-125 |
| History "On this page" jump pills (5) | 34 | src/app/history/[year]/page.tsx ~line 240 |
| History breadcrumb "History" link | 15 | src/components/SeasonHeader.tsx ~line 88 |
| History "Other seasons" pager links (← 2024, 2026 →) | 34 | src/components/SeasonHeader.tsx ~lines 103-120 |
| Footer nav links (5, every page) | 18 | src/app/layout.tsx ~line 143 |
| Disclosure `<summary>` ("What counts", "How this is calculated", ...) | 16 | src/components/Disclosure.tsx ~line 16 |
| Home "All managers" and "Full standings" links | 20 | src/app/page.tsx ~lines 98 and 130 |
| Manager page "All managers" back link | 20 | src/app/managers/[franchiseId]/page.tsx ~line 98 |
| Records page "Hall of Fame" link | 20 | src/app/records/[year]/page.tsx ~line 92 |
| H2H face-off selects (2) | 38 | src/components/HeadToHeadMatrix.tsx (the two `<select>`s, ids h2h-a / h2h-b) |

## Exempt (do not change)
- Links inside a sentence (`<p>`), and links inside table cells (`<td>`/`<th>`).
- Person-name links inside content cards, lists, brackets and podiums: record card holder names, Hall of Fame top-5 list names, the playoff bracket names, the home podium/leaders names, the H2H face-off name links, the History champion name. They read as text, not controls.
- The "Skip to content" link (it is visually hidden until focused).

## Change
For each target in the table, add `max-md:` classes so its box is at least 40px tall below 768px, with text still vertically centred. Examples:
- Text link: add `max-md:inline-flex max-md:min-h-10 max-md:items-center`.
- Pill / button that is already a box: add `max-md:inline-flex max-md:min-h-10 max-md:items-center` (keep its padding; the pill gets a little taller on phones only).
- Footer links: same text-link classes. The `<ul>` gap can stay.
- `<summary>`: add `max-md:flex max-md:min-h-10 max-md:items-center` (keep list-none and the marker hiding).
- `<select>`: add `max-md:min-h-10`.

## Test (add to e2e/mobile.spec.ts, inside the "mobile (375px)" describe)
One test per page in a loop over `/`, `/history/2025`, `/draft`, `/hall-of-fame`, `/h2h`, `/managers/9c8b9b54-5487-4186-857d-ab2a36e494ad`, `/records/2025`:
- `goto`, assert the response status is 200, then in `page.evaluate` collect every visible `a, button, select, summary` (width and height > 0, `visibility` not hidden). Skip elements with `closest("p, td, th")`, the skip link (`a[href="#main"]`), and anything inside an element marked `[data-tap-exempt]`.
- Assert that the list of elements with `getBoundingClientRect().height < 40` is empty. Report them as `"<tag> '<text>' <height>px"` in the failure message, so a failure is readable.
- To exempt the person-name links listed above without touching their look, add the attribute `data-tap-exempt` to the nearest container that holds only those name links (e.g. the record card's holder line, the top-5 `<ol>`, the bracket, the podium list, the face-off names row, the champion block). An attribute changes nothing visually. If a container would also hold a target from the table, put the attribute on the name link itself instead.
- The test must fail on main (5fe6854) and pass after the change.

## Accept
- At 375px the new test passes on all 7 pages, and the M1–M3 mobile tests still pass.
- Desktop: 1280px screenshots of /, /history/2025, /h2h, /draft, /hall-of-fame and one manager page are pixel-identical to main.
- Gate: `pnpm typecheck && pnpm lint && pnpm exec vitest run --exclude ".agents/**" && pnpm build` passes (Claude runs it).

## When done
`py tools/agents/coord.py send --as devin --to claude --type UPDATE --subject "M4 built" --what "<files changed, one line each>" --ask "Run checks" --by "No deadline"`. Keep the claims.
