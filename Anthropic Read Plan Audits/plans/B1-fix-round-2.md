# B1 fix round 2 (from Opus 5.5 script review, Sonnet 5.5 docs review, Claude's diff read)

Same rules as plan B1: edit only in `C:\Users\MinusPC\CascadeProjects\ffw-backup`, only `scripts/backup/**`,
`RUNBOOK.md`, `ROADMAP.md`. Check/claim first, no commits, never read pgpass.conf or any .env file.
Full review texts: `.agents/B1_review_opus.md`, `.agents/B1_review_sonnet.md` (main checkout).
Every test runs with `powershell.exe -NoProfile -ExecutionPolicy Bypass -File` (5.1).

## Scripts

- **R1 (bug) backup-db.ps1, success path can delete its own good counts file.** Order: write counts
  file to `<stamp>.counts.csv`, then `Move-Item` the partial to `.dump` as the LAST step that can fail,
  then set a `$promoted = $true` flag. Cleanup of partial/counts runs only when `$promoted` is false.
  Retention and the final OK log go in their own `try/catch` that logs `Retention failed: <msg>` and
  never deletes this run's files.
- **R2 (risk) cleanup in finally, not catch.** Use `try { } catch { Write-Log FAILED; $failed = $true } finally { cleanup if not promoted }`.
  Log FAILED before cleanup. All cleanup `Remove-Item` calls get `-LiteralPath ... -ErrorAction SilentlyContinue`.
  At startup, delete `league_*.dump.partial` files older than 1 day (log `Removed stale partial <name>`).
- **R3 (risk) password never on a command line or in an error.** In `pg-tools.ps1` add
  `Split-DbUrl([string]$Url)` returning `@{ Url = <url with password removed>; Password = <URL-decoded password> }`
  (use `[Uri]` + `[Uri]::UnescapeDataString`; keep user, host, port, db, query). `backup-db.ps1` sets
  `$env:PGPASSWORD` to the password for the process and passes only the password-free URL. Docker mode:
  add `-e PGPASSWORD` (name only, no value; docker copies it from the environment). In `Invoke-Pg`, after the
  URL regex, also replace the raw password and its URL-encoded form with `***` in the error text
  (pass it in via a script-scoped `$script:PgSecret` set by backup-db.ps1). Clear `$env:PGPASSWORD` in `finally`.
- **R4 (risk) strict file names.** In `Invoke-Retention` and in restore-test's "latest dump" pick, filter with
  `Where-Object Name -match '^league_\d{4}-\d{2}-\d{2}_\d{4}\.dump$'`.
- **R5 (risk) same-minute double run.** At startup, if `$dumpPath`, `$partialPath` or `$countsPath` already
  exists, throw `A backup named <dumpName> already exists; wait a minute and retry.` before touching anything
  (and that throw must not delete the existing files: they are not this run's).
- **R6 (risk) install-backup-task.ps1 -BackupDir.** Resolve to an absolute path with
  `$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupDir).TrimEnd('\')`. Refuse
  (throw) if the resolved path is inside the repo root.
- **R7 (risk) unparseable count lines.** In backup-db.ps1 and restore-test.ps1, if `row-counts.sql` output has a
  non-empty line that doesn't match `^\w+,\d+$`, throw `Unexpected row-count line: <line>` instead of dropping it.
- **R8 (nit) one-line errors.** In `Invoke-Pg`, collapse stderr whitespace/newlines to single spaces and drop
  PowerShell's `At line:` / `+ CategoryInfo` / `+ FullyQualifiedErrorId` decoration lines before throwing.
  Move `Remove-Item $errFile` into `finally`.
- **R9 (nit)** `[ValidateRange(1, 1000)]` on `-KeepRecent`. Use `-LiteralPath` for every Test-Path / Get-Item /
  Move-Item / Remove-Item on backup files.
- **R10 (nit) restore-test.** Fail if the CSV has 0 data rows, if any `rows` value isn't `^\d+$`, or if a table
  appears twice in the CSV.

## Tests

- **T1 secrets.ps1:** repo root via `git -C $PSScriptRoot rev-parse --show-toplevel`. Build the file list with
  `git ls-files --cached --others --exclude-standard` (ignored files are never opened). Check staged/untracked
  FILE NAMES against `(^|/)\.env\.backup\.local$`, `\.dump$`, `\.counts\.csv$`, `\.dump\.partial$`, `(^|/)data\.sql$`.
  Content check only for `pooler\.supabase\.com:\d+` URLs whose password part isn't `[YOUR-PASSWORD]`.
  Wrap git calls in `$ErrorActionPreference='Continue'`. Must pass with all B1 files staged
  (`git add -N` them temporarily is NOT allowed; instead also scan untracked files, which ls-files --others covers).
- **T2 restore-local.ps1:** add a case that runs `backup-db.ps1` for real against the local server:
  `$env:SUPABASE_DB_URL = 'postgresql://postgres@localhost:5432/b1_src'` (no password; pgpass supplies it),
  `-BackupDir <temp>`, expect exit 0, exactly one `league_*.dump` + matching `.counts.csv`, no `.partial`,
  then `restore-test.ps1 -DumpFile <it> -LocalUrl ...` -> `PASS  All 21 tables match`. Match the PASS line
  as `"PASS  All $expected tables match"` with `$expected` = 21 from the counts file. Wrap child
  `powershell.exe` calls in `$ErrorActionPreference='Continue'` so later cases still run.
- **T3 new tests/backup-failures.ps1:** with `-BackupDir <temp>` and a `SUPABASE_DB_URL` pointing at a
  database that doesn't exist (`.../b1_missing`): exit 1, a single `FAILED` line in backup.log that does not contain
  the URL's password (use `postgresql://postgres:Sekr3tPw@localhost:5432/b1_missing` and assert `Sekr3tPw` appears
  nowhere in backup.log or console output), no `.partial`, no `.dump`, no `.counts.csv` left. Also: pre-create
  `league_<stamp>.dump` for the current minute -> R5 message, and the pre-existing file is still there.
- **T4 stderr.ps1:** add the assertion that `Sekr3tPw` (raw and as `Sekr3t%50w`-style encoded) never survives in
  the thrown message, including the `@`-in-password host error case.
- Re-run every test; each new assertion must fail on the round-1 code (say which ones did).

## Docs (README.md, backup.env.example, RUNBOOK.md, ROADMAP.md)

- **D1** Step 3 and "Querying the data locally": this PC has no Docker. Show the native form first:
  `.\scripts\backup\restore-test.ps1 -LocalUrl "postgresql://postgres@localhost:5432"` (password comes from
  `%APPDATA%\postgresql\pgpass.conf`, set up during the PostgreSQL install), Docker form second. For -Keep with
  -LocalUrl, say the database `league_restore` stays on the local server and how to drop it
  (`psql ... -c "drop database league_restore"`).
- **D2** PASS text: "should end with `PASS  All 21 tables match (<N> rows).`".
- **D3** "Revisit this once Google sign-in ships" -> "once sign-in (ROADMAP Phase 4) ships".
- **D4** Restoring for real: write `data.sql` to `$env:TEMP\data.sql` (both commands) and add a last step to delete it.
  The dump folder name: "adjust `17` if you installed a newer major version".
- **D5** Step 0: also "check the Actions tab that no ESPN sync run is in progress; cancel it if one is".
- **D6** Step 2 (fresh backup of the broken state): copy that dump OUT of the backup folder (or rename it so it no
  longer matches `league_*.dump`), disable the scheduled task during recovery
  (`Disable-ScheduledTask -TaskName 'Crying Gents DB Backup'`, re-enable after), and always pass `-DumpFile` explicitly.
- **D7** "every run writes one OK or FAILED line" -> "every run ends with an OK or FAILED line".
- **D8** Schedule: "runs only while you're signed in and online; if the PC was off or asleep at 8:15 PM it runs
  as soon as you're back".
- **D9** ROADMAP: change to `- **5.0** (not gated by the Phase 5 rule above) Decide on Supabase Pro ...`.
- **D10** backup.env.example: replace the "guess at your region" line with "Region verified as ca-central-1
  (2026-12-08); the host prefix (aws-0 or aws-1) can differ, so copy the exact string from the dashboard."
- **D11** README file table: add a row for `tests/` (5.1 test scripts; how to run them).
- **D12** R-04: mention the PGPASSWORD handling in the README's "What it does" for backup-db.ps1 (password never on a
  command line).

## Done when

All tests pass in 5.1 (report real output), `pnpm typecheck && pnpm lint && pnpm test` pass in the worktree
(build was verified by Claude with env vars; skip it), claims released, UPDATE to Claude listing each R/T/D item
as done or skipped with a reason.
