# AGENTS.md

Fantasy football league platform. Mirrors an ESPN league in 2026, replaces it in 2027.

## Priorities (in order — when these conflict, lower number wins)

1. Scoring correctness. A wrong score is worse than a missing feature.
2. Schema invariants (see "Never do this"). Violations are expensive to unwind.
3. Type safety. No `any`. No unchecked casts.
4. Shipping speed.

## Stack

- Next.js 15+ (App Router), TypeScript strict mode, statically exported
  (`output: "export"` in `next.config.ts` — no server runtime)
- Supabase (Postgres + Auth + RLS)
- GitHub Pages (hosting, custom domain thecryinggents.org) + GitHub
  Actions (build/deploy on push, scheduled ESPN sync)
- Tailwind CSS
- Vitest for unit tests, Playwright for e2e

## Commands

```bash
pnpm dev            # local dev server
pnpm build          # production build — must pass before any PR
pnpm test           # unit tests
pnpm test:e2e       # playwright
pnpm lint           # eslint, zero warnings allowed
pnpm typecheck      # tsc --noEmit
pnpm db:migrate     # apply migrations to Supabase
pnpm db:types       # regenerate TS types from schema — run after every migration
```

Before finishing any task: `pnpm typecheck && pnpm lint && pnpm test && pnpm build` must all pass.

`pnpm typecheck` is `next typegen && tsc --noEmit`. The typegen step is
required, not cosmetic — Next generates `LayoutProps`/`PageProps` into the
gitignored `.next/types`, so a clean checkout has no such types without it.

## CI / deploy

Three workflows: `ci.yml` (PR status check), `deploy.yml` (push to `main` →
Pages), `sync.yml` (scheduled ESPN sync). Node 22 is a hard floor — pnpm 11
requires >= 22.13.

Non-secret config comes from the Actions `vars` context
(`NEXT_PUBLIC_SUPABASE_URL`, `ESPN_LEAGUE_ID`); everything else from `secrets`.
A missing key in either context expands to an empty string rather than failing,
so a wrong context yields a green build serving a broken site.

Full details and the pitfalls behind them: `.devin/rules/ci-and-deploy.md`.

## Architecture invariants

### 1. Scoring is data, never code

Fantasy points are computed by joining `stat_lines` against `scoring_rules` for
that season. There is exactly one scoring function:

```ts
// lib/scoring/engine.ts
computePoints(statLines: StatLine[], rules: ScoringRule[]): number
```

- No scoring logic anywhere else in the codebase.
- No hardcoded point values. Not in constants, not in defaults, not in seed
  files outside `supabase/seed/`.
- Adding a scoring category = an INSERT into `stat_categories` + `scoring_rules`.
  If a feature request seems to require changing `engine.ts`, stop and flag it.

### 2. Stat providers are swappable

All external stat data enters through one interface:

```ts
// lib/providers/types.ts
interface StatProvider {
  name: string;
  fetchWeeklyStats(year: number, week: number): Promise<NormalizedStatLine[]>;
  fetchPlayers(): Promise<NormalizedPlayer[]>;
}
```

- Implementations live in `lib/providers/{espn,sleeper,tank01}/`.
- Provider-specific field names, ID formats, and quirks stay inside that folder.
- Nothing outside `lib/providers/` may import a provider directly. Use the
  factory in `lib/providers/index.ts`, selected via `STAT_PROVIDER` env var.
- Provider player IDs go in `player_external_ids`, never in `players` or
  `stat_lines`.

### 3. Franchises vs teams

- `franchises` = permanent identity across all seasons. All-time records,
  head-to-head history, and user ownership attach here.
- `teams` = one season's name/logo/record. Disposable.
- Any query spanning more than one season must join through `franchise_id`.
  Joining on team name or `team.id` across seasons is a bug.

### 4. Seasons are immutable once locked

When `seasons.is_locked = true`, that season's matchups, lineups, and scores
are read-only. Historical scores must never change because a scoring rule was
edited later — rules are season-scoped for exactly this reason.

## Database

- Schema of record is `supabase/migrations/`. Never edit tables via the
  Supabase dashboard.
- Every migration is additive where possible. Destructive changes require an
  explicit note in the PR body.
- RLS is on for every table. Default deny.
- Regenerate types after every migration: `pnpm db:types`.

## Auth model

- Supabase Auth, email magic link. No password flows.
- A user is linked to a franchise via `franchises.owner_user_id`.
- Three roles: `member` (own team), `commissioner` (all teams, settings),
  `viewer` (public read).
- League history pages are public read. Everything else requires auth.

## Never do this

- Hardcode a point value, roster slot count, or record definition.
- Put a provider's player ID in `stat_lines` or `players`.
- Query across seasons via `teams` instead of `franchises`.
- Mutate a locked season's data.
- Call a stat provider from a React component or page. Sync jobs only.
- Commit secrets. `SUPABASE_SERVICE_ROLE_KEY` is server-side only and must
  never appear in a file under `app/` that lacks `"use server"` or lives in
  `app/api/`.
- Use `any`, `@ts-ignore`, or non-null assertions to silence the compiler.
- Add a dependency without noting why in the PR body.

## Conventions

- Server Components by default. `"use client"` only when you need interactivity.
- Data fetching in Server Components or Route Handlers, never `useEffect`.
- Zod-validate every external payload — provider responses and form input both.
- Money/points: `numeric` in Postgres, `number` in TS, always round for display
  only, never in storage.
- Dates stored UTC, displayed in US Eastern (NFL scheduling default).

## When requirements are ambiguous

Ask before implementing. Do not guess at league rules, scoring values, or
roster configuration — these are league-specific and wrong guesses silently
corrupt data. Flag the ambiguity and stop.

## Coordination

Claude Code and Devin work side by side in **one checkout, on the same branch**. These rules keep
them from overlapping. They override any conflicting instruction elsewhere, including an agent's
own default workflow.

### Ground rules

- **Ask the user before deleting, overwriting, or committing anything.**
- **Do not switch branches** (no `git checkout <branch>`, `git switch`, `git stash` + checkout,
  rebase onto another branch) without asking the user. Both agents share this working tree.
- **Stage files by name only**: `git add path/to/file1 path/to/file2`.
  **Never** `git add -A`, `git add .`, `git add -u`, `git commit -a`, or any wildcard that can sweep
  up the other agent's work.
- **The user does all merges.** Agents never merge, and never push to the default branch.

### The coordination folder: `.agents/` (git-ignored)

| File | Purpose |
|------|---------|
| `.agents/claims.md` | Table of who has claimed which files, plus audit locks and their scope files |
| `.agents/audits/<audit>.scope.md` | Scope file of one audit lock: owner, status, and the paths it owns |
| `.agents/inbox/claude.md` | Claude's inbox |
| `.agents/inbox/devin.md` | Devin's inbox |
| `.agents/log.md` | Newest-first record of claims, releases, locks, unlocks and handovers |

Use the CLI instead of editing these files by hand (run from the repo root, `--as` is you):

```
python tools/agents/coord.py status                              # claims, locks, unread counts
python tools/agents/coord.py inbox   --as claude                 # your unread messages
python tools/agents/coord.py check   --as claude FILE...         # exit 1 if a file is the other agent's
python tools/agents/coord.py claim   --as claude FILE... --note "why"
python tools/agents/coord.py release --as claude FILE...         # or --all
python tools/agents/coord.py lock    --as claude AUDIT --scope FILE... --note "what"
python tools/agents/coord.py unlock  --as claude AUDIT --note "no pending dependents"
python tools/agents/coord.py handover --as claude --to devin FILE...   # or --audit AUDIT
python tools/agents/coord.py send    --as claude --to devin --type REQUEST --subject "..." \
                                     --what "..." --ask "..." --by "..." [--re MSG_ID]
python tools/agents/coord.py done    --as claude MSG_ID          # or --updates for all UPDATEs
python tools/agents/coord.py log
```

`claim`, `release`, `lock`, `unlock` and `handover` write the log entry **and** send the required
UPDATE to the other agent automatically.

### Claims

1. Before editing a file, run `coord.py check` on it. If it fails, the file belongs to the other
   agent (by claim or by an audit lock): do not edit it, send a REQUEST (or BLOCKER) instead.
2. Claim the file (`coord.py claim`) before the first edit. A claimed folder covers everything in it.
3. Release it (`coord.py release`) as soon as you are finished with it.
4. Every claim and release must be announced with an UPDATE (the CLI does this).

### Audit locks

- Each audit has **one owner**, who owns all of the audit's scope files (listed in its
  `.agents/audits/<audit>.scope.md`) until unlock. The other agent treats them as claimed.
- The lock covers **both the review phase and the fix phase**.
- **No tests or builds inside a locked audit's scope unless the user asks.**
- The owner unlocks once the audit's finished findings have **no pending dependents**. The owner
  decides the unlock and asks the user only when a dependency is unclear.
- Every unlock must be announced with an UPDATE (the CLI does this).

### Audit dependencies

Every audit finding gets a **Depends on** field:

```
### F-03: <short title>
- Files: path/to/file
- Behavior: <the behavior this finding changes>
- Depends on: F-01 (both change how reach is computed) | none
- Status: open | fixed | verified
```

- Keep **fix order** separate from **review order**. Review in whatever order makes sense; fix in
  dependency order.
- Fixes depend on each other **only when they change the same behavior**, not merely the same file.
  Two unrelated fixes in one file are independent.
- Group the fix order into phases and mark **unlock points**: the place after which every finished
  finding has no pending dependents, so the owner may unlock (or release part of the scope).

```
## Fix order
### Phase 1: F-01, F-04
### Phase 2: F-03 (depends on F-01)
--- UNLOCK POINT: F-01, F-03, F-04 have no pending dependents ---
### Phase 3: F-02
--- UNLOCK POINT: audit complete ---
```

### Inbox messages

Each agent has one inbox. Unread messages are on top (newest first). Handled messages are moved to
the **Read** section and marked done (`coord.py done`), **never deleted**. Handle BLOCKERs first.

Every message has a heading (id, date, sender, type, subject) and exactly four lines:

```
### [C-20261122-153000] 2026-11-22 15:30 | from claude | REQUEST | Subject
- What: what this is about
- Ask: what you want the other agent to do
- By when: deadline, or "No deadline"
- Reply to: where the answer goes (the sender's inbox)
```

| Type | Meaning |
|------|---------|
| REVIEW | Review this without changing anything, and reply with findings |
| UPDATE | Started, finished, unlocked, or handed over. No reply needed. Required for every claim, release or unlock |
| REQUEST | I need a change in a file you have claimed |
| QUESTION | A question about your work |
| BLOCKER | Your claim is stopping me; handle this first |

- Replies go in the **other agent's** inbox and point back to the original message
  (`coord.py send ... --re <original id>`, which prefixes the subject with `Re <id>:`).
- Neither agent can wake the other. **After leaving a message, tell the user** (for example
  "I left a REQUEST for Devin; please tell Devin to check its inbox"). The user will say
  "check your inbox" to the other agent.
- When the user says "check your inbox": run `coord.py inbox --as <you>`, handle each message,
  reply where needed, then mark it done.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
