---
plan: B1
audit: none (owner handoff "Crying-Gents-DB-Backup-Handoff.md", 2026-12-08)
executor: Devin, model swe-2-high (free)
verifiers: claude-opus-5-5-high (script review), claude-sonnet-5-5-high (docs review). Paid, approved by the owner 2026-12-08, no cap.
depends_on_plan: none (does not touch any sync file)
deadline: none
status: APPROVED by the owner 2026-12-08 (Q1 PostgreSQL 17 full install, no Docker; Q2 sibling worktree; Q3 Devin runs in smart mode). Step 1 is already done by Claude.
---

# B1: Nightly local backups of the Supabase database, proven to restore

## Context you need (nothing else is assumed)

- The site reads Supabase Postgres at build time. `sync.yml` writes to it Fri 6am ET and Mon/Tue 1am ET.
- Supabase project `ywkoycbycdhbpwezvdgy`, region ca-central-1, Postgres 17.11, 31 MB.
  As of 2026-12-08: 21 tables in `public`, 21 RLS policies. The only Supabase function the
  policies call is `auth.role()`. `franchises.owner_user_id` references `auth.users(id)`.
  All `id` defaults are `gen_random_uuid()` (core Postgres, no extension needed).
  Extensions live in schema `extensions`, and no public column depends on them.
- Free plan = no restorable Supabase backups. These scripts are the only copies.
- This PC: Windows PowerShell 5.1.26100 (`powershell.exe`, what Task Scheduler runs) and pwsh 7.6.
  Neither `pg_dump` nor Docker is installed yet (owner installs per Q1).
  Documents is redirected to OneDrive (`C:\Users\MinusPC\OneDrive\Documents`), so the default
  backup folder is already synced off this PC.
- The handoff file's code blocks are the starting point. The handoff is saved as
  `Anthropic Read Plan Audits/Crying-Gents-DB-Backup-Handoff.md`. Copy the files out of it exactly,
  then apply only the fixes listed in Step 3.
- Invariants this plan touches: never commit secrets (the repo is public); no GitHub workflow changes;
  nothing writes to Supabase (backup is read-only; "restore for real" is a manual runbook the owner runs).
- Coordination: another thread has uncommitted sync work in the main checkout (sync scripts,
  `package.json`, `pnpm-lock.yaml`, `.gitignore`, a migration). Work only in the worktree from Q2.
  Check and claim before editing; stage by name; do NOT commit until the owner has reviewed the diff.

## Files

- Create (in the worktree):
  - `scripts/backup/README.md`, `backup-db.ps1`, `restore-test.ps1`, `install-backup-task.ps1`,
    `pg-tools.ps1`, `row-counts.sql`, `supabase-stubs.sql`
  - `scripts/backup/backup.env.example` (moved, see Fix 1. NOT `.env.backup.example` in the root)
  - `scripts/backup/tests/` (Pester-free test scripts, see Acceptance tests)
- Edit: `RUNBOOK.md` (new section before "## Commands reference"), `ROADMAP.md` (one line under Phase 5).
- Do NOT touch: `.gitignore`, `.github/workflows/*`, `package.json`, `pnpm-lock.yaml`, anything in
  `scripts/` outside `scripts/backup/`, `supabase/`, `src/`, `app/`.

## Step 1: Set up (DONE by Claude, 2026-12-08)

- Worktree: `C:\Users\MinusPC\CascadeProjects\ffw-backup`, branch `backup/local-db-backups` from
  `origin/main` (c5b951e), no upstream set. `pnpm install --frozen-lockfile` run there.
- ALL file edits for this plan happen in that folder. The main checkout
  (`C:\Users\MinusPC\CascadeProjects\Fantasy Football Website`) is only for reading the handoff and this plan,
  and for running `py tools/agents/coord.py` (the `.agents/` folder lives only there).
- Claim paths with the worktree prefix, e.g. `coord.py claim --as devin ../ffw-backup/scripts/backup`.
- PostgreSQL 17 is installed by the owner at `C:\Program Files\PostgreSQL\17` (service on localhost:5432).
  The superuser password is in `%APPDATA%\postgresql\pgpass.conf`, which psql/pg_restore read
  automatically. Use `-LocalUrl "postgresql://postgres@localhost:5432"` (no password in the URL).
  Never print or copy that file. If PostgreSQL is not installed yet, do tests 1 to 3 and 5 and skip test 4.

## Step 2: Copy the handoff files

Copy each code block from the handoff into the path shown, byte for byte, except put the
`.env.backup.example` content in `scripts/backup/backup.env.example`.
Check: `git -C ..\ffw-backup status --short` lists only `scripts/backup/`.

## Step 3: Fixes (each one small; do not change anything else)

- **Fix 1. Example env file is gitignored.** `.gitignore` has `.env*` with only `!.env.example` excepted,
  so `.env.backup.example` would never be committed (checked: `git check-ignore -v .env.backup.example`
  matches line 41). Use `scripts/backup/backup.env.example`. Update every mention in README.md and the
  `Get-DbUrl` error message ("Copy scripts/backup/backup.env.example to .env.backup.local in the repo root").
  The real file stays `.env.backup.local` in the repo root (ignored by `.env*`).
  Check: `git check-ignore scripts/backup/backup.env.example` -> no output, exit 1;
  `git check-ignore .env.backup.local` -> prints the path.
- **Fix 2. A failed run leaves a broken dump that later counts as "latest".** In `backup-db.ps1`, dump to
  `league_<stamp>.dump.partial`; rename to `.dump` only after the size, counts and `pg_restore --list`
  checks pass. In `catch`, delete the `.partial` and the counts file of this run if they exist.
  Retention and restore-test only look at `league_*.dump`, so they never see a partial.
- **Fix 3. Counts and dump come from different moments.** If a sync runs between them, the restore
  test fails for no real reason. Run `row-counts.sql` before AND after `pg_dump`. If the two results
  differ, log `Data changed during backup, retrying`, delete the partial, and retry once.
  On a second mismatch, fail. Write the after-counts to the `.counts.csv`.
- **Fix 4. restore-test passes without anything to compare.** When the `.counts.csv` is missing,
  print the table and exit 1 with `FAIL  No counts file next to the dump`, unless `-NoCompare` is passed.
  Also flag any restored table that isn't in the CSV as a mismatch.
- **Fix 5. `Get-PgMode` can throw on an odd folder name.** Filter the EDB folders to names matching
  `^\d+$` before the `[int]` sort.
- **Fix 6. README accuracy.**
  - "Either one works" is wrong for `restore-test.ps1`: the CLI tools alone have no server. Say:
    backups need pg_dump 17+ (CLI tools or Docker); the restore test needs Docker or a local Postgres 17
    server (`-LocalUrl`). Recommend the full PostgreSQL 17 install for this PC (Q1).
  - Docker for the nightly task only works if Docker Desktop is running at that time. Say so.
  - Note that Documents may already be in OneDrive, in which case no `-BackupDir` is needed.
  - Bare `pg_restore` / `psql` in "Restoring for real" assume PATH; give the full EDB path form
    `& "C:\Program Files\PostgreSQL\17\bin\psql.exe"`.
- **Fix 7. "Restoring for real" can leave production empty.** Rewrite steps 3 to 5:
  - Step 0: disable the "ESPN sync" workflow (Actions -> ESPN sync -> Disable) so a sync can't write mid-restore. Re-enable at the end.
  - `pnpm db:migrate` (`supabase db push`) only applies migrations missing from the migration history;
    it will NOT re-create a dropped table whose migration is recorded. Say: if tables are missing,
    stop and ask for help (no automated path in this plan).
  - Put the TRUNCATE and the data load in ONE transaction:
    `psql ... --single-transaction -v ON_ERROR_STOP=1 -c "SET session_replication_role = replica" -c "<truncate list> cascade" -f data.sql`.
    If anything fails, nothing is emptied.
  - Replace the hardcoded table list with a query the owner runs first to generate it:
    `select string_agg(format('%I', table_name), ', ' order by table_name) from information_schema.tables where table_schema='public' and table_type='BASE TABLE';`
    (21 tables today; the list drifts when a migration adds a table.)

## Acceptance tests (write first, in `scripts/backup/tests/`; each must fail on the handoff code where noted)

Run every test with **`powershell.exe -NoProfile -File`** (5.1), not pwsh.

1. `parse.ps1`: parses every `.ps1` in `scripts/backup/` with
   `[System.Management.Automation.Language.Parser]::ParseFile` -> 0 errors in 5.1.
2. `retention.ps1`: creates 40 empty-but-1KB files `league_2026-10-01_2015.dump` .. across Oct to Dec
   in a temp dir, dot-sources the retention block (extract it into a function `Invoke-Retention` in
   `pg-tools.ps1` to make it testable) with KeepRecent 14 -> keeps exactly the newest 14 plus the first of
   Oct, Nov, Dec (17 if none overlap), deletes matching `.counts.csv`, and ignores `.dump.partial` files.
3. `stderr.ps1`: with `$ErrorActionPreference='Stop'`, call `Invoke-Pg` (native mode) on
   `cmd.exe /c "echo boom 1>&2 & exit 0"` via a stub tool -> no exception; with `exit 3` -> throws, and the
   message contains `boom` but never `postgresql://user:secret@` when that string is in the stderr.
4. `restore-local.ps1` (needs Q1 installed): build a real dump without Supabase: create DB
   `b1_src` on the local server, run `supabase-stubs.sql`, then every file in `supabase/migrations/` in
   name order, insert 3 rows into `leagues`, `pg_dump --format=custom --schema=public --no-owner --no-privileges`,
   write a counts CSV with `row-counts.sql`, then `restore-test.ps1 -DumpFile <it> -LocalUrl <local>` ->
   `PASS  All 21 tables match`. Delete one line from the CSV -> FAIL (Fix 4). Remove the CSV -> exit 1 (Fix 4).
   If any migration fails on the stubs, STOP and report it (it means the stubs are incomplete).
5. Secret scan: `git -C ..\ffw-backup diff --cached` and the working tree contain no `pooler.supabase.com:`
   string with a password, no `.env.backup.local`, no `*.dump` and no `*.counts.csv`.

## Step 4: Docs

- RUNBOOK.md, before "## Commands reference":
  `## Database backups` + 3 to 5 lines: nightly local dumps on the owner's PC, where they go, monthly
  restore test, link to `scripts/backup/README.md`.
- ROADMAP.md, Phase 5 list: `- **5.0** Decide on Supabase Pro (daily backups) before the 2027 season, when Supabase becomes the system of record. Local backups (scripts/backup/) keep running either way.`
- R-04 grep: `grep -rn "not yet implemented\|UNVERIFIED\|TODO\|backup" AGENTS.md ROADMAP.md RUNBOOK.md .devin/rules`
  and fix anything this change makes false.

## Step 5: Verification by subagents (paid, approved)

Claude launches these after Devin's UPDATE, as separate read-only Devin runs in the worktree
(`--permission-mode normal`). Devin (executor) does not launch them; it fixes what they find:

- **Script review, `--model claude-opus-5-5-high`:** review `scripts/backup/*.ps1` and `*.sql` for
  PowerShell 5.1 behavior (native stderr under Stop, `$LASTEXITCODE`, scoping of functions defined in
  `if` blocks, quoting of paths with spaces), secret leaks to console/log/process list, retention
  correctness, partial-file handling, and whether each test in Acceptance tests would fail on the
  handoff code. Reply with findings only, each with file:line and a failing scenario.
- **Docs review, `--model claude-sonnet-5-5-high`:** check README/RUNBOOK/ROADMAP against the scripts:
  every flag, path, default, and output line mentioned exists and matches.

Fix real findings, re-run the tests, and include both reports in the UPDATE to Claude.
Claude then reads the diff itself before it goes to the owner.

## Verification gate (in the worktree)

`pnpm typecheck && pnpm lint && pnpm test && pnpm build` -> all pass (the change adds no TS, so a
failure here means something outside this plan; STOP and report it).

## STOP and ask the owner if

- A migration fails against `supabase-stubs.sql` in test 4.
- Anything would need `.gitignore`, a workflow, or a file outside `scripts/backup/`, RUNBOOK.md, ROADMAP.md.
- You would need the real database password or the real `.env.backup.local`. You never create or read it.
- Any step would write to Supabase.

## Done when

Tests 1 to 5 pass in 5.1, both verifier reports are addressed, the gate passes, Claude has read the
diff, and the owner has reviewed it. Then (owner's go) commit by name on `backup/local-db-backups`,
push, open the PR. After merge the owner creates `.env.backup.local`, runs `backup-db.ps1` then
`restore-test.ps1` -> `PASS  All 21 tables match`, then `install-backup-task.ps1`.

## Owner questions (answer before Devin starts)

- **Q1. Postgres tools on this PC.** Recommended: PostgreSQL 17 full install from EDB (server + CLI
  tools). It gives native `pg_dump` for the nightly job and a local server for restore tests, with no
  Docker. Alternative: Docker Desktop (heavier, and must be running at backup time).
- **Q2. Where Devin works.** Recommended: a separate git worktree folder next to the repo
  (`CascadeProjects\ffw-backup`) on branch `backup/local-db-backups`, so the other thread's uncommitted
  sync work is never touched. Alternative: new files in the main checkout, uncommitted, branch made later.
- **Q3. How Devin runs.** The plan needs shell commands (powershell.exe tests, git, pnpm). The wake
  script runs Devin in edits-only mode with no commands. Recommended: run Devin interactively in the
  Devin app so you approve commands, or let me wake it in "smart" mode.
