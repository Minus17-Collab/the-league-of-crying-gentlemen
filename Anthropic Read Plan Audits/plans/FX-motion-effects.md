---
plan: FX1 + FX2, motion effects batch 1
author: Claude (planner/auditor)
executor: Devin, model swe-2-high (free). Run FX1, then FX2, as two separate sessions.
auditor: Claude, plus a blind subagent that is only told what to test (no Devin Opus unless the owner says so)
depends_on_plan: none (main @ aae4ccb, 2026-12-14)
deadline: none
status: APPROVED 2026-12-14 (owner saw the preview https://claude.ai/artifact/ExV7bzwyQDYYDcxHd2PNip and said "apply it across the board"). Nothing is committed until the owner reviews the diff.
---

# Motion effects, batch 1 (FX1: counters + foil, FX2: bracket line draw)

## Why
The owner picked three effects from a motion sampler on 2026-12-14 to make the site feel more
polished and fun:
1. **Number counters.** Record values on the Hall of Fame and the manager career stats count up
   from zero the first time they scroll into view.
2. **Foil sheen.** A gold light band sweeps across the champion cards (Hall of Fame), the champion
   hero (History season pages) and the gold accolade badges.
3. **Bracket line draw.** The playoff bracket on History season pages gets real connector lines
   between rounds (there are none today), and they draw in toward the championship card.

Effects explicitly NOT in this batch (owner/coordinator decision): 3D tilt, scramble text, split-text
titles, custom cursor, smooth scroll, page transitions, marquee. Do not add them.

## Invariants (repeat, do not skip)
- **Works without JavaScript.** The server-rendered HTML must already show the final state: real
  numbers, drawn lines, normal cards. JS only *adds* motion on top. Never hide content with CSS that
  only JS can undo, except behind a `data-armed` attribute that JS itself sets.
- **prefers-reduced-motion: reduce = no motion at all.** JS must check
  `matchMedia("(prefers-reduced-motion: reduce)")` and do nothing. Every new keyframe animation lives
  inside `@media (prefers-reduced-motion: no-preference) { ... }`. Keep the existing reduced-motion
  block at the bottom of globals.css (~line 133) unchanged.
- **No new npm dependencies.** No GSAP, Framer Motion, Lenis. Plain CSS + IntersectionObserver +
  requestAnimationFrame. pnpm-lock.yaml must not change.
- Animate only `transform`, `opacity` and `background-position`. No layout shift: a counter must not
  change the width of its box while it counts (see FX1 step 3).
- Static export: pages render at build time and there is no client fetch. No data changes, no
  Supabase writes, no migrations.
- TypeScript strict: no `!` non-null assertions and no `any` (lint bans both). Do not disable or
  `eslint-disable` any lint rule. In effects, only call `setState` from inside an
  IntersectionObserver or requestAnimationFrame callback, never synchronously in the effect body
  (the React hooks lint rejects that; ScrollTable.tsx ~line 38 shows the accepted pattern).
- Phone rules from the mobile work still hold: 0px sideways overflow at 375px, controls at least
  40px tall. e2e/mobile.spec.ts and e2e/managers.spec.ts must keep passing UNCHANGED.
- Colours: only the existing palette tokens in globals.css (gold, ivory, amber, burgundy, charcoal).
- Coordination: work in worktree `.worktrees\fx-N` off latest origin/main, on branch `claude/fx-N`.
  Stage files by name. Do NOT commit or push. The owner reviews the diff first.

## Shared building block: "in view once" (built in FX1, reused in FX2)
`src/lib/motion/inView.ts` exports one plain function (not a hook):

```ts
export function observeInViewOnce(
  el: Element,
  { onArm, onEnter, threshold = 0.35 }: { onArm?: () => void; onEnter: () => void; threshold?: number },
): () => void // returns cleanup
```
Rules, in this order:
1. If `window.matchMedia("(prefers-reduced-motion: reduce)").matches` -> return a no-op cleanup.
   Neither callback is ever called.
2. If `typeof IntersectionObserver === "undefined"` -> same, no-op.
3. If the element is NOT on screen right now (`rect.top >= innerHeight || rect.bottom <= 0`), call
   `onArm()` (the element may now be put into its "before" state, because the user cannot see it).
   If it IS on screen, do not arm (no flash of the final state turning into the start state).
4. Observe with `threshold`. On the first intersecting entry call `onEnter()` and disconnect.

`src/components/motion/Reveal.tsx` ("use client"): renders `<div ref className={className}>{children}</div>`
and in a `useEffect` calls `observeInViewOnce` with `onArm: () => { el.dataset.armed = "" }` and
`onEnter: () => { el.dataset.inview = "" }`. It sets DOM attributes directly (no React state).
CSS then keys off `[data-armed]` (hide the start state) and `[data-inview]` (play).

---

## FX1: number counters + foil sheen (one session)

### Files
Create:
- src/lib/motion/inView.ts
- src/lib/motion/countable.ts
- src/lib/motion/countable.test.ts
- src/components/motion/Reveal.tsx
- src/components/motion/CountUp.tsx
- e2e/motion.spec.ts

Edit (ONLY the parts named):
- src/app/globals.css: add one block `/* Motion: foil sheen (FX1) */` above the reduced-motion block.
- src/components/RecordCard.tsx: the headline value span in `RecordCard` (~line 235) only.
- src/app/managers/[franchiseId]/page.tsx: `HeroStat` (~line 363) and `StatCard` (~line 389) only.
- src/app/hall-of-fame/page.tsx: the Champions section (~lines 210-235) only.
- src/app/history/[year]/page.tsx: the `champion-hero` section (~line 206) only.
- src/components/AccoladeBadges.tsx: the `li` className only.
- src/components/ChampionshipBanners.tsx: the wrapper and the banner Link className only.

Do NOT touch: src/lib/data/*, src/lib/records/format.ts, scripts/, supabase/, .github/, package.json,
pnpm-lock.yaml, layout.tsx, MobileNav.tsx, ScrollTable.tsx, the managers LIST page, the home page file itself,
the bracket markup (that is FX2), any e2e spec that already exists.

### Steps
1. **Tests first** in countable.test.ts (Vitest). `parseCountable(text)` returns
   `{ prefix, value, decimals, grouped, suffix }` or `null`; `formatCountFrame(c, progress)` formats
   `value * progress` with the same prefix, decimals, grouping and suffix. Accept only this shape:
   optional `+`/`-`, digits (optionally grouped with commas), optional decimals, optional suffix
   `%` or ` wins`. Cases (input -> parse result):
   - `"1,834.56"` -> value 1834.56, decimals 2, grouped true
   - `"12"` -> value 12, decimals 0, grouped false
   - `"62.5%"` -> value 62.5, decimals 1, suffix `%`
   - `"+2.35 wins"` -> prefix `+`, value 2.35, suffix ` wins`; `"-1.07 wins"` -> prefix `-`, value 1.07
   - `"4.5"` -> decimals 1; `"0"` -> value 0
   - `"A+"`, `"B-"`, `"—"`, `"8-3"`, `"3-11-1"`, `"1st"`, `""`, `"Josh Allen"` -> `null`
   Frame cases:
   - **Round trip:** for EVERY parseable case above, `formatCountFrame(c, 1) === input` exactly.
   - `formatCountFrame(parse("1,834.56"), 0)` -> `"0.00"`; `(…, 0.5)` -> `"917.28"`
   - `formatCountFrame(parse("12,345"), 0.5)` -> `"6,172"` (whole numbers round down while counting,
     so they never show the final value early)
   - `formatCountFrame(parse("+2.35 wins"), 0)` -> `"+0.00 wins"`
   Also export `easeOutCubic(t)`; test `easeOutCubic(0) === 0`, `easeOutCubic(1) === 1`,
   `easeOutCubic(0.5) === 0.875`.
   Run `pnpm vitest run src/lib/motion` -> FAILS (module does not exist). Record that.
2. Implement countable.ts until those tests pass. Use `toLocaleString("en-US", …)` with
   `minimumFractionDigits = maximumFractionDigits = decimals` and `useGrouping = grouped`.
3. **CountUp** (`src/components/motion/CountUp.tsx`, "use client"), props `{ value: string; durationMs?: number }`
   (default 1200):
   - Always renders `<span data-countup ref className="inline-block">{text}</span>` where `text`
     starts as `value` (so server HTML and no-JS show the real number).
   - If `parseCountable(value)` is null or its value is 0, do nothing else.
   - Otherwise `useEffect` -> `observeInViewOnce(span, { onArm, onEnter })`:
     - onArm: measure `span.getBoundingClientRect().width`, set `span.style.minWidth` to that px
       value (no layout shift), then in a requestAnimationFrame set `text` to `formatCountFrame(c, 0)`.
     - onEnter: only if armed, run a requestAnimationFrame loop for `durationMs` setting
       `text = formatCountFrame(c, easeOutCubic(elapsed / durationMs))`; on the last frame set
       `text = value` exactly and `span.dataset.countupDone = ""`.
     - Cleanup cancels the frame loop and the observer, and puts `text` back to `value`.
4. Use CountUp:
   - RecordCard.tsx: `{value}` in the headline span becomes `<CountUp value={value} />`. Keep the
     span and its classes. (This also animates /records/[year], which uses the same card. That is
     intended.)
   - managers/[franchiseId]/page.tsx: the value div in `HeroStat` and in `StatCard` wraps
     `<CountUp value={value} />`. Records like "41-29" and "—" stay static by design (parse = null).
5. **Foil CSS** (globals.css, new block, exact rules):
   ```css
   /* Motion: foil sheen (FX1). Idle state shows nothing; the band is parked off the card. */
   .foil { position: relative; isolation: isolate; overflow: hidden; }
   .foil::after {
     content: ""; position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
     background: linear-gradient(115deg, transparent 38%, rgb(232 218 185 / 0.55) 45%,
       rgb(243 233 210 / 0.75) 50%, rgb(232 184 109 / 0.55) 55%, transparent 62%);
     background-size: 250% 100%; background-position: 120% 0;
     mix-blend-mode: color-dodge; opacity: 0.35;
   }
   @media (prefers-reduced-motion: no-preference) {
     [data-inview] .foil::after { animation: foil-sweep-once 1.4s ease-in-out var(--foil-delay, 0ms) 1; }
     .foil:hover::after, .foil:focus-visible::after { animation: foil-sweep 1.2s ease-in-out 1; }
   }
   @keyframes foil-sweep-once { from { background-position: 120% 0; } to { background-position: -20% 0; } }
   @keyframes foil-sweep { from { background-position: 120% 0; } to { background-position: -20% 0; } }
   ```
   (Two keyframe names on purpose: a hover after the in-view sweep must play again.) The colours are
   gold-200, ivory and amber from the palette.
6. Apply foil:
   - hall-of-fame/page.tsx Champions: wrap the existing grid `div` in `<Reveal>` (move the grid
     classes onto Reveal's `className`), add `foil` to each `champion-card` Link className, and give
     card `i` `style={{ "--foil-delay": `${i * 150}ms` } as React.CSSProperties}` so they sweep one
     after another.
   - history/[year]/page.tsx: wrap the `champion-hero` section in `<Reveal>` and add `foil` to the
     section className. Nothing else in that file changes in FX1.
   - AccoladeBadges.tsx: add `foil` to the `li` className ONLY when `!a.shame` (hover sweep only;
     badges are not wrapped in Reveal, so they do not sweep on scroll). This already covers every
     page that shows badges (home, managers list, manager page, Hall of Fame).
   - ChampionshipBanners.tsx (home page banners, "across the board" per the owner): wrap the
     outer `div` in `<Reveal>` (move its classes onto Reveal), add `foil` to each banner Link, and
     the same 150ms `--foil-delay` stagger.
7. **e2e** `e2e/motion.spec.ts`, viewport 1280x900 unless stated. Run each against main FIRST and
   record that it FAILS (except the "unchanged" checks, marked *):
   - Counters, no-JS baseline: in a context with `javaScriptEnabled: false`, read every
     `[data-countup]` text on /hall-of-fame -> list A. There must be at least 20, and none is
     `"0.00"`. (fails on main: no `[data-countup]`)
   - Counters armed: normal context, load /hall-of-fame, wait for `networkidle`. At least one
     `[data-countup]` below the fold reads as zero (matches `/^[+-]?0(\.0+)?(%| wins)?$/`).
   - Counters finish exactly: scroll each `[data-countup]` into view, wait 1600ms, read the list ->
     it equals list A exactly, and every element has `data-countup-done` or was never armed.
   - Same three checks on Brent Morgan's manager page (find the href from /managers by name, as
     managers.spec.ts does; do not hardcode an id).
   - Reduced motion: context `reducedMotion: "reduce"`. On /hall-of-fame, no element has
     `data-armed`; scroll to the last record card and read its value within 100ms -> equals list A's
     value; `document.getAnimations()` has no animation named `foil-sweep-once` or `foil-sweep`
     after hovering the first `.champion-card`.
   - Foil: /hall-of-fame, every `.champion-card` has class `foil` (3 cards as of 2026-12-14: 2023,
     2024, 2025). Scroll #champions into view -> within 600ms `document.getAnimations()` contains an
     animation whose `animationName` is `foil-sweep-once`.
   - Foil on badges: on Brent Morgan's page, every `.accolade-badges li` that has the gold border
     class has `foil`, and none with the burgundy (shame) border has it.
   - /history/2025: `section.champion-hero` has class `foil`.
   - Home page: every championship banner link has class `foil` (3 as of 2026-12-14).
   - * At 375x812: /hall-of-fame, /history/2025 and Brent Morgan's page have
     `document.documentElement.scrollWidth <= 375`.
8. Gate (below), then screenshots saved to `.agents/screens/fx1/` (inject
   `.site-header{position:static !important}` for full-page shots):
   - /hall-of-fame and Brent Morgan's page at 375 and 1280, full page, `reducedMotion: "reduce"`
     (final state).
   - One shot of the Champions grid at 1280 taken mid-sweep (hover the first card, wait 600ms).

### FX1 acceptance criteria
- With JS off or reduced motion on, every number on the Hall of Fame and the manager page is the
  same text it is on main today (compare list A to a no-JS run on main: identical).
- With motion on, a number below the fold shows 0 until scrolled to, then reaches the exact final
  text in about 1.2s. Numbers already on screen at load do not animate and never flash.
- No layout shift while counting: the record card's title does not move (its bounding box top/left
  at frame 0 and at the end differ by 0px).
- Foil band is invisible at rest, sweeps once (left to right, 150ms stagger) when the Champions grid
  or the champion hero scrolls into view, and again on hover. Text stays readable in the mid-sweep
  screenshot. Shame badges never get foil.
- All existing e2e specs pass unchanged. No pixel change at rest on /, /h2h, /draft, /managers.

---

## FX2: playoff bracket connector lines with line draw (one session, after FX1 is merged)

### Data facts (live DB, 2026-12-14)
Winners bracket games per round (`matchups.playoff_bracket = 'winners'`):
- 2024: 4 -> 2 -> 1 (8 teams). 2025: 4 -> 2 -> 1 (8 teams).
- 2023: 2 -> 2 -> 1 (6 teams, seeds 1 and 2 had byes; byes are NOT stored as games). /history/2023
  is its own page with no bracket, but the helper must still handle this shape.
- 2026: no playoff games yet. Mid-playoffs, a round may exist without its next round.
- Games come back ordered by week only, so the order inside a round is arbitrary today. Lines need
  each pair of feeder games to sit next to the game they feed. That is why the helper reorders.

### Files
Create: src/lib/bracket/layout.ts, src/lib/bracket/layout.test.ts, e2e/bracket.spec.ts
Edit: src/app/history/[year]/page.tsx (the "Playoff bracket" section ~lines 272-293 only; MatchupCard
is unchanged), src/app/globals.css (one new block `/* Motion: bracket line draw (FX2) */`).
Do NOT touch: league.ts, the placement and consolation sections, SortableStandings, anything from FX1
except to import Reveal.

### Steps
1. **Tests first** in layout.test.ts. `layoutBracket(rounds: PlayoffMatchup[][])` returns
   `{ rounds: PlayoffMatchup[][]; links: Array<"pair" | "straight" | null> }` where `links[r]` says how
   round r connects to round r+1 (length = rounds.length - 1).
   Rules:
   - The last round keeps its order. Work backwards. A game in round r *feeds* a child in round r+1
     when they share a `teamId`.
   - `"pair"`: round r has exactly 2x the child count, every child has exactly 2 feeders, and every
     game feeds exactly one child. Round r is reordered to child order, and within a child its two
     feeders are ordered by the lowest seed in each game (null seed = last; ties keep input order).
   - `"straight"`: same count, every child has exactly 1 feeder (the other team had a bye), every game
     feeds exactly one child. Round r is reordered to child order.
   - Otherwise `null`, and round r keeps its input order.
   - The child order itself comes from the round after it, so the order flows back from the final.
     Before that, the round that feeds the final is sorted by lowest seed (best seed on top).
   - More than 3 rounds -> every link is `null` (the layout would wrap at lg).
   Fixtures: build them from the real games below (use fake team ids like `"t-brent"`).
   - 2025 (seeds): wk15 Brent(1)-Bryan(9), Zack(2)-Kendall(8), Trent(3)-Trevon(6), Marcus(5)-Bradly(4);
     wk16 Brent(1)-Trevon(6), Zack(2)-Bradly(4); wk17 Bradly(4)-Trevon(6).
     Expect links `["pair","pair"]`; round 2 order [Brent-Trevon, Zack-Bradly]; round 1 order
     [Brent-Bryan, Trent-Trevon, Zack-Kendall, Marcus-Bradly]. Feed the round-1 games in shuffled
     order and expect the same result.
   - 2024: wk15 Bradly(1)-Trevon(10), Brent(2)-Lucas(5), Marcus(3)-Leah(8), Kendall(6)-Trent(4);
     wk16 Brent(2)-Trevon(10), Trent(4)-Leah(8); wk17 Brent(2)-Leah(8).
     Expect round 1 [Bradly-Trevon, Brent-Lucas, Marcus-Leah, Kendall-Trent], links `["pair","pair"]`.
   - 2023-shaped (byes): wk15 Marcus(3)-Zack(6), Lucas(4)-Kendall(5); wk16 Trevon(1)-Lucas(4),
     Bryan(2)-Marcus(3); wk17 Bryan(2)-Lucas(4). Expect links `["straight","pair"]`, round 2
     [Trevon-Lucas, Bryan-Marcus], round 1 [Lucas-Kendall, Marcus-Zack].
   - Mid-playoffs: only the four 2025 wk15 games -> links `[]`, order unchanged.
   - Two rounds where a child has 3 feeders or a game feeds nothing -> that link is `null`.
   - A game with a null team does not break anything (it simply has fewer team ids).
   Run `pnpm vitest run src/lib/bracket` -> FAILS first. Record it.
2. Implement layout.ts (pure, no React, no Supabase import).
3. **Markup** in the Playoff bracket section:
   - `const { rounds, links } = layoutBracket(winnersRounds)` and render `rounds` instead of
     `winnersRounds` (labels still come from `winnersRoundLabel` with the same index).
   - Wrap the grid in `<Reveal className="bracket grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-12">`.
     Each round column gets `data-testid="bracket-round"`.
   - Round body: keep `flex flex-1 flex-col justify-around gap-3` and add `lg:justify-normal lg:gap-0`.
   - Each MatchupCard is wrapped in
     `<div className="bracket-slot relative lg:flex lg:flex-1 lg:flex-col lg:justify-center lg:py-1.5">`.
     Below lg the wrapper is a plain block, so phones and tablets look exactly as they do today
     (only the order of round-1 cards may differ).
   - Inside each slot, add `aria-hidden` spans (`hidden lg:block`, class `bracket-line`, colour
     `bg-gold-500/40`, thickness 2px), using `links`:
     - Slot j in round r with `links[r] === "pair"`: an **out** line `absolute left-full top-[calc(50%-1px)] h-0.5 w-6 origin-left bracket-line-x`
       and a **join** line `absolute left-[calc(100%+1.5rem-1px)] w-0.5 bracket-line-y`, which is
       `top-1/2 h-1/2 origin-top` when j is even and `bottom-1/2 h-1/2 origin-bottom` when j is odd.
     - Slot k in round r+1 when `links[r] === "pair"`: an **in** line
       `absolute right-full top-[calc(50%-1px)] h-0.5 w-6 origin-left bracket-line-x`.
     - Slot j in round r with `links[r] === "straight"`: one out line of width `w-12` (no join, no in).
     - Each line gets `style={{ "--draw-delay": "<ms>" }}`: out `r*700`, join `r*700+250`, in
       `r*700+450` (r = the source round).
   - Geometry check (why this works): slots in a column are equal height, so the two feeders of
     child k are centred exactly one slot-height apart and their midpoint is the child's centre.
4. **CSS** (globals.css, new block):
   ```css
   /* Motion: bracket line draw (FX2). Lines are drawn by default; JS only arms the start state. */
   @media (prefers-reduced-motion: no-preference) {
     .bracket[data-armed] .bracket-line-x { transform: scaleX(0); }
     .bracket[data-armed] .bracket-line-y { transform: scaleY(0); }
     .bracket[data-armed][data-inview] .bracket-line-x { animation: bracket-draw-x 250ms ease-out var(--draw-delay, 0ms) both; }
     .bracket[data-armed][data-inview] .bracket-line-y { animation: bracket-draw-y 250ms ease-out var(--draw-delay, 0ms) both; }
   }
   @keyframes bracket-draw-x { from { transform: scaleX(0); } to { transform: scaleX(1); } }
   @keyframes bracket-draw-y { from { transform: scaleY(0); } to { transform: scaleY(1); } }
   ```
5. **e2e** `e2e/bracket.spec.ts` (record that each fails on main, except *):
   - /history/2025 at 1280x900: 3 `bracket-round` columns; the first card of round 1 contains
     "Brent Morgan" and "Bryan Morgan"; exactly 15 visible `.bracket-line` elements
     (4 out + 4 join + 2 in + 2 out + 2 join + 1 in).
   - Geometry at 1280 (reduced motion, so lines are at full size): for each card in rounds 2 and 3,
     its in line's vertical centre is within 2px of the card's vertical centre; for each feeder pair,
     the top join's bottom edge and the bottom join's top edge are within 2px of each other and of
     the child's centre.
   - /history/2024 at 1280: round 1 order is Bradly-Trevon, Brent-Lucas, Marcus-Leah, Kendall-Trent
     (read the manager names in DOM order).
   - No JS (`javaScriptEnabled: false`) at 1280: 15 lines visible and every line's computed
     `transform` is `none`.
   - Motion on: load /history/2025 at the top, then the bracket has `data-armed` and the first
     out line's computed transform is `matrix(0, 0, 0, 1, 0, 0)`. Scroll #playoffs into view, wait
     1800ms: every line's transform is `none` or `matrix(1, 0, 0, 1, 0, 0)`.
   - Reduced motion: no `data-armed` on the bracket at any point.
   - * At 375x812 and 768x1024: every `.bracket-line` is hidden, and scrollWidth <= viewport width.
6. Gate, then screenshots to `.agents/screens/fx2/`: the bracket section of /history/2025 and
   /history/2024 at 1280 (reduced motion) and 375, plus one frame mid-draw at 1280 (scroll in,
   wait 500ms).

### FX2 acceptance criteria
- 2024 and 2025 brackets at 1280: every game has a line to the game it fed, the lines meet exactly
  (screenshot shows no gaps or overshoot), and the best seed is on top.
- The lines draw in round by round (about 2s total) the first time the bracket scrolls into view.
  With JS off or reduced motion, the lines are simply there.
- Below 1024px: no lines, same layout as today, 0 overflow at 375.
- Mid-playoffs (a round without its next round): no lines for that gap and no errors.
- Placement and consolation sections unchanged. All existing e2e specs pass unchanged.

---

## STOP and ask (send Claude a note, do not guess)
- Any number, name or ordering on a page changes in its final state other than the round-1 bracket
  order in FX2.
- Any change needed outside the listed files, a new colour, or a new dependency.
- Any lint rule you want to disable, or the hooks lint rejects the pattern above.
- The real bracket data does not match the data facts above (for example a 2025 round with a bye).
- Lighthouse/perf worry: if a page gets more than about 40 `[data-countup]` elements, stop and report
  the count rather than optimising on your own.

## Verification gate (each session)
`pnpm typecheck && pnpm lint && pnpm vitest run --exclude ".agents/**" && pnpm build`, then
`pnpm test:e2e` against the production build (serve `out/`, the dev server is flaky for e2e).
Report the real output.
Docs grep (R-04):
`grep -rn "not yet implemented\|UNVERIFIED\|TODO\|animation\|motion\|bracket" -i AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
and fix anything made false. Add one line to AGENTS.md conventions: "Motion: no animation libraries;
use observeInViewOnce + CSS under prefers-reduced-motion: no-preference; final state must render
without JS."

## Report back to Claude
Files changed with +/- counts, each test name and whether it failed on main first, the gate
output, screenshot paths, and any STOP item. Do not commit.
