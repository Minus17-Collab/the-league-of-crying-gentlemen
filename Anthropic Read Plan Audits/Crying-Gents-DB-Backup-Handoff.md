# Handoff: local database backups for The League of Crying Gents

**For the Project:** please have Devin do this. Below are the context, the task for Devin, and the full contents of every file to add. Create each file exactly as given, at the path shown.

## Context

- Repo: `Minus17-Collab/the-league-of-crying-gentlemen` (public). The site is a Next.js static export on GitHub Pages; Supabase Postgres is read at build time, and `sync.yml` writes to it three times a week.
- Supabase project `ywkoycbycdhbpwezvdgy`, Postgres 17, about 30 MB. As of 2026-12-08: 21 public tables, roughly 60k rows (48,682 stat_lines, 10,523 lineup_entries, 307 matchups, 636 draft_picks).
- Supabase's free plan has no restorable backups. Supabase's guidance is to export your own data regularly and keep copies off-site.
- Decision: stay on Supabase and back up locally to Bryan's Windows PC on a schedule. These backups are not run from GitHub Actions.
- Already tested in a Linux Postgres sandbox against the real migrations: the restore approach (supabase-stubs.sql, then drop schema public, then pg_restore), row-count matching, and the data-only restore back into Supabase (session_replication_role = replica). **The PowerShell scripts have not been run on Windows yet.**

## Task for Devin

1. Add the files below on a branch `backup/local-db-backups`.
2. Review the `.ps1` scripts for Windows PowerShell 5.1 compatibility. Fix real bugs, but don't change what they do: dump the `public` schema with pg_dump 17+ (native install or the `postgres:17` Docker image), write a `.counts.csv` next to each dump, keep the newest 14 backups plus the first backup of each month, and restore-test against plain Postgres using `supabase-stubs.sql`. Native stderr must never abort the script under `$ErrorActionPreference = 'Stop'`. The connection string must never be printed or logged.
3. Confirm `.env.backup.local` is gitignored (the existing `.env*` rule should cover it) and that nothing writes backups inside the repo.
4. Add a short "Database backups" section to RUNBOOK.md that links to `scripts/backup/README.md`.
5. Add a line to ROADMAP.md: decide on Supabase Pro before the 2027 season, when Supabase becomes the system of record.
6. Don't add any backup step to the GitHub workflows.
7. Open a PR. CI must pass: typecheck, lint, test, build.

**Acceptance:** PR merged, RUNBOOK and ROADMAP updated, no secrets or dump files committed. Bryan then follows the README's one-time setup on his PC. His first `backup-db.ps1` run followed by `restore-test.ps1` should end with `PASS  All 21 tables match`.

## Files

### `.env.backup.example`

```bash
# Local database backups (scripts/backup/). Copy this file to
# .env.backup.local in the repo root — that name is already gitignored by
# the `.env*` rule, and this repo is public, so never commit the real one.
#
# Supabase dashboard -> Connect (top bar) -> "Session pooler" connection
# string. Use the Session pooler, not "Direct connection": the direct host
# is IPv6-only on the free plan and won't resolve on most home networks.
# Replace [YOUR-PASSWORD] with the database password (Project Settings ->
# Database -> Reset database password if you don't have it). If the
# password has symbols like @ # / or %, URL-encode them (@ -> %40).
# The host below is a guess at your region; copy the exact string from the dashboard.
SUPABASE_DB_URL=postgresql://postgres.ywkoycbycdhbpwezvdgy:[YOUR-PASSWORD]@aws-0-ca-central-1.pooler.supabase.com:5432/postgres
```

### `scripts/backup/README.md`

````markdown
# Local database backups

Scripts that back up the Supabase database to your PC and prove the
backups restore. Supabase's free plan keeps no backups you can restore
from, so these are the only copies outside Supabase itself.

| File | What it does |
|---|---|
| `backup-db.ps1` | Dumps the `public` schema to `Documents\crying-gents-backups\league_<date>_<time>.dump`, saves exact row counts next to it, checks the dump is readable, prunes old copies |
| `restore-test.ps1` | Restores a dump into a throwaway local Postgres and checks every table's row count matches. `-Keep` leaves it running so you can query it |
| `install-backup-task.ps1` | Schedules `backup-db.ps1` daily in Windows Task Scheduler |
| `pg-tools.ps1` | Shared helpers (finds pg_dump or Docker) |
| `row-counts.sql`, `supabase-stubs.sql` | SQL used by the scripts |

Retention: the newest 14 backups, plus the first backup of each month
forever. Each dump is small (a few MB), so this stays tiny.

## One-time setup

1. **Postgres tools.** Either one works:
   - **PostgreSQL 17 command line tools** — EDB installer from
     postgresql.org/download/windows. In the component list you only need
     "Command Line Tools". The scripts find it in `C:\Program Files\PostgreSQL\`
     even if it isn't on PATH.
   - **Docker Desktop** — the scripts use the `postgres:17` image. Also
     needed for `restore-test.ps1` unless you run your own Postgres server.

   It must be version 17 or newer: Supabase runs Postgres 17, and an older
   `pg_dump` refuses to dump it.

2. **Connection string.** Copy `.env.backup.example` to
   `.env.backup.local` in the repo root and paste in the **Session pooler**
   string from the Supabase dashboard (Connect button, top bar) with your
   database password. `.env*` files are already gitignored — keep it that
   way, this repo is public.

3. **First backup and restore test**, from the repo root in PowerShell:

   ```powershell
   .\scripts\backup\backup-db.ps1
   .\scripts\backup\restore-test.ps1
   ```

   The restore test should end with `PASS  All 21 tables match`.

   If Windows blocks the scripts ("running scripts is disabled"), run once:
   `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then
   `Get-ChildItem .\scripts\backup\*.ps1 | Unblock-File`.

4. **Schedule it:**

   ```powershell
   .\scripts\backup\install-backup-task.ps1
   ```

   Runs daily at 8:15 PM. If the PC is off or asleep then, it runs as soon
   as it's back. Change the time with `-At '7:00 AM'`.

## Keeping a copy off this PC

A backup that only lives on one hard drive dies with that drive. Easiest
fix: point the backups at your OneDrive folder so they sync automatically.

```powershell
.\scripts\backup\install-backup-task.ps1 -BackupDir "$env:OneDrive\crying-gents-backups"
```

(Pass the same `-BackupDir` to `restore-test.ps1` when you test.)

## Routine

- **Check** `backup.log` in the backup folder now and then — every run
  writes one `OK` or `FAILED` line.
- **Restore test** once a month and before any risky change (big
  migration, letting an agent loose on the schema).
- **Before 2027**, when the site replaces ESPN and Supabase becomes the
  only copy of new data, consider Supabase Pro ($25/mo, daily backups).
  Keep these scripts running either way.

## Restoring for real

If Supabase data is ever lost or damaged:

1. Run `restore-test.ps1 -DumpFile <the good dump>` first to confirm it's
   the one you want.
2. Take a fresh backup of the current state, even if it's broken, in
   case you need something from it.
3. If tables are missing or the schema is damaged, re-create it from the
   migrations first: `pnpm db:migrate`. That keeps Supabase's grants and
   RLS setup intact, which a full schema restore would not.
4. Empty the league tables, then load only the data from the dump.
   In the Supabase SQL editor:

   ```sql
   truncate leagues, franchises, seasons, teams, stat_categories,
     scoring_rules, roster_slots, players, player_external_ids, stat_lines,
     matchups, lineup_entries, transactions, draft_picks, record_definitions,
     awards, draft_pick_grades, trade_grades, data_gaps, sync_runs,
     record_results cascade;
   ```

   Then from PowerShell, turn the dump into a data-only SQL file and load
   it in one transaction. `session_replication_role = replica` skips
   foreign-key checks during the load, since the dump's table order isn't
   parent-first; this is the same method Supabase's own restore guide uses.

   ```powershell
   pg_restore --data-only --no-owner --no-privileges -f data.sql <the good dump>
   psql --dbname "<session pooler URL>" --single-transaction -v ON_ERROR_STOP=1 `
     -c "SET session_replication_role = replica" -f data.sql
   ```

5. Re-run the ESPN sync workflow so the site rebuilds.

## Querying the data locally

```powershell
.\scripts\backup\restore-test.ps1 -Keep
```

Then connect any SQL tool (DBeaver, pgAdmin, VS Code) to
`postgresql://postgres:restoretest@localhost:55432/league_restore`.
Remove it with `docker rm -f cryinggents-restore-test`.

## What's not in the backup

Only the `public` schema. That's all of the league data. Supabase's
internal schemas (auth, storage) are left out: the site doesn't use
logins or file storage yet. Revisit this once Google sign-in ships.
````

### `scripts/backup/backup-db.ps1`

```powershell
<#
.SYNOPSIS
  Backs up the League of Crying Gents Supabase database to this PC.

.DESCRIPTION
  Dumps the `public` schema (every league table, its data, the RLS
  policies and the public_sync_status view) to a timestamped .dump file,
  writes an exact row count for every table next to it, checks that the
  dump is readable, and prunes old copies.

  Retention: the newest -KeepRecent backups, plus the first backup of
  every month (kept forever as monthly snapshots).

  Uses pg_dump 17+ if it is installed, otherwise Docker Desktop
  (postgres:17 image). Nothing is written to Supabase.

.EXAMPLE
  .\scripts\backup\backup-db.ps1
.EXAMPLE
  .\scripts\backup\backup-db.ps1 -BackupDir "$env:OneDrive\crying-gents-backups"
#>
[CmdletBinding()]
param(
  [string]$BackupDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'crying-gents-backups'),
  [string]$EnvFile = (Join-Path $PSScriptRoot '..\..\.env.backup.local'),
  [int]$KeepRecent = 14
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pg-tools.ps1')

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$BackupDir = (Resolve-Path $BackupDir).Path
$logFile = Join-Path $BackupDir 'backup.log'

function Write-Log([string]$msg) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  Add-Content -Path $logFile -Value $line
}

try {
  $dbUrl = Get-DbUrl -EnvFile $EnvFile
  $mode = Get-PgMode
  Write-Log "Starting backup (using $mode) -> $BackupDir"

  $stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
  $dumpName = "league_$stamp.dump"
  $countsName = "league_$stamp.counts.csv"

  # 1. Dump the public schema. --no-owner/--no-privileges keep it restorable
  #    into a plain Postgres that doesn't have Supabase's roles.
  Invoke-Pg -Mode $mode -Tool 'pg_dump' -MountDir $BackupDir -PgArgs @(
    '--dbname', $dbUrl, '--format=custom', '--schema=public', '--no-owner', '--no-privileges',
    '--file', (Get-PgPath -Mode $mode -MountDir $BackupDir -Name $dumpName)
  ) | Out-Null

  $dumpPath = Join-Path $BackupDir $dumpName
  if (-not (Test-Path $dumpPath) -or (Get-Item $dumpPath).Length -lt 1024) {
    throw "Dump file is missing or suspiciously small: $dumpPath"
  }

  # 2. Exact row counts, so a restore can be checked against them later.
  $counts = Invoke-Pg -Mode $mode -Tool 'psql' -MountDir $BackupDir -ScriptsDir $PSScriptRoot -PgArgs @(
    '--dbname', $dbUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1',
    '-f', (Get-PgPath -Mode $mode -ScriptsDir $PSScriptRoot -Name 'row-counts.sql' -FromScripts)
  )
  $counts = @($counts | Where-Object { $_ -match '^\w+,\d+$' })
  if ($counts.Count -eq 0) { throw 'Row count query returned nothing.' }
  Set-Content -Path (Join-Path $BackupDir $countsName) -Value (@('table,rows') + $counts)

  # 3. Make sure the dump is a readable archive with table data in it.
  $toc = Invoke-Pg -Mode $mode -Tool 'pg_restore' -MountDir $BackupDir -PgArgs @(
    '--list', (Get-PgPath -Mode $mode -MountDir $BackupDir -Name $dumpName)
  )
  $dataEntries = @($toc | Where-Object { $_ -match 'TABLE DATA' }).Count
  if ($dataEntries -lt $counts.Count) {
    throw "Dump lists $dataEntries tables of data but the database has $($counts.Count) tables."
  }

  $total = ($counts | ForEach-Object { [long]($_ -split ',')[1] } | Measure-Object -Sum).Sum
  $sizeKb = [math]::Round((Get-Item $dumpPath).Length / 1KB)
  Write-Log "OK  $dumpName  ($sizeKb KB, $($counts.Count) tables, $total rows)"

  # 4. Retention: newest $KeepRecent + first backup of each month.
  $dumps = Get-ChildItem -Path $BackupDir -Filter 'league_*.dump' | Sort-Object Name
  $monthly = $dumps | Group-Object { $_.Name.Substring(7, 7) } | ForEach-Object { $_.Group[0].Name }
  $recent = $dumps | Select-Object -Last $KeepRecent | ForEach-Object { $_.Name }
  foreach ($d in $dumps) {
    if ($recent -contains $d.Name -or $monthly -contains $d.Name) { continue }
    Remove-Item $d.FullName
    $csv = Join-Path $BackupDir ($d.BaseName + '.counts.csv')
    if (Test-Path $csv) { Remove-Item $csv }
    Write-Log "Pruned $($d.Name)"
  }
  exit 0
}
catch {
  Write-Log "FAILED  $($_.Exception.Message)"
  exit 1
}
```

### `scripts/backup/pg-tools.ps1`

```powershell
# Shared helpers for backup-db.ps1 and restore-test.ps1.
# Finds the Postgres client tools (native install or Docker) and runs them.

$script:PgImage = 'postgres:17'
$script:PgBinDir = $null

function Get-DbUrl([string]$EnvFile) {
  if ($env:SUPABASE_DB_URL) { return $env:SUPABASE_DB_URL }
  if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
      if ($line -match '^\s*SUPABASE_DB_URL\s*=\s*(.+?)\s*$') {
        $value = $Matches[1].Trim('"').Trim("'")
        if ($value) { return $value }
      }
    }
  }
  throw "No SUPABASE_DB_URL found. Copy .env.backup.example to .env.backup.local in the repo root and paste in the Session pooler connection string."
}

# Runs a native command with all output discarded and returns its exit code.
# Windows PowerShell 5.1 turns redirected native stderr into terminating
# errors when $ErrorActionPreference is 'Stop', so relax it just here.
function Invoke-Quiet([scriptblock]$Block) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Block *> $null } finally { $ErrorActionPreference = $prev }
  return $LASTEXITCODE
}

function Get-PgMajor([string]$exe) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $v = & $exe --version 2>$null } finally { $ErrorActionPreference = $prev }
  if ($v -match '(\d+)(\.\d+)?') { return [int]$Matches[1] }
  return 0
}

# Returns 'native' or 'docker'. Native needs pg_dump 17+ (the Supabase
# server is Postgres 17, and pg_dump refuses to dump a newer server).
function Get-PgMode {
  $candidates = @()
  $onPath = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($onPath) { $candidates += $onPath.Source }
  # The EDB installer doesn't add itself to PATH, so look in the usual place too.
  $candidates += Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
    Sort-Object { [int]$_.Directory.Parent.Name } -Descending -ErrorAction SilentlyContinue |
    ForEach-Object { $_.FullName }

  foreach ($exe in $candidates) {
    if ((Get-PgMajor $exe) -ge 17) {
      $script:PgBinDir = Split-Path $exe -Parent
      return 'native'
    }
  }
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    if ((Invoke-Quiet { docker info }) -eq 0) { return 'docker' }
    throw 'Docker is installed but not running. Start Docker Desktop, or install the PostgreSQL 17 command line tools.'
  }
  throw 'Need pg_dump 17 or newer. Install the PostgreSQL 17 "Command Line Tools" (EDB installer), or install Docker Desktop.'
}

# Path to hand the tool for a file in the backup folder (or scripts folder).
function Get-PgPath([string]$Mode, [string]$MountDir, [string]$ScriptsDir, [string]$Name, [switch]$FromScripts) {
  if ($Mode -eq 'docker') {
    if ($FromScripts) { return "/scripts/$Name" } else { return "/backup/$Name" }
  }
  if ($FromScripts) { return (Join-Path $ScriptsDir $Name) } else { return (Join-Path $MountDir $Name) }
}

# Runs pg_dump / psql / pg_restore and returns stdout lines. Throws with the
# tool's stderr if it exits non-zero.
function Invoke-Pg([string]$Mode, [string]$Tool, [string[]]$PgArgs, [string]$MountDir, [string]$ScriptsDir, [string]$Container) {
  $errFile = [IO.Path]::GetTempFileName()
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'   # native stderr must not abort PowerShell 5.1
  try {
    if ($Container) {
      $out = & docker @(@('exec', $Container, $Tool) + $PgArgs) 2> $errFile
    } elseif ($Mode -eq 'docker') {
      $dockerArgs = @('run', '--rm')
      if ($MountDir) { $dockerArgs += @('-v', "${MountDir}:/backup") }
      if ($ScriptsDir) { $dockerArgs += @('-v', "${ScriptsDir}:/scripts:ro") }
      $dockerArgs += @($script:PgImage, $Tool) + $PgArgs
      $out = & docker @dockerArgs 2> $errFile
    } else {
      $exe = Join-Path $script:PgBinDir "$Tool.exe"
      $out = & $exe @PgArgs 2> $errFile
    }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prev
  }
  $err = (Get-Content $errFile -Raw -ErrorAction SilentlyContinue)
  Remove-Item $errFile -ErrorAction SilentlyContinue
  if ($code -ne 0) {
    # Never echo the connection string (it contains the DB password).
    $msg = "$Tool exited with code $code. $err" -replace 'postgres(ql)?://[^\s"]+', 'postgresql://***'
    throw $msg.Trim()
  }
  return $out
}
```

### `scripts/backup/restore-test.ps1`

```powershell
<#
.SYNOPSIS
  Proves a backup actually restores: loads it into a throwaway local
  Postgres and checks every table's row count against the backup's
  .counts.csv.

.DESCRIPTION
  By default it starts a temporary postgres:17 container (Docker Desktop),
  restores the newest backup into it, compares row counts, and removes the
  container. Add -Keep to leave it running so you can query the data
  locally (connection details are printed at the end).

  With -LocalUrl it uses a Postgres 17 server you installed yourself
  instead of Docker, restoring into a database named league_restore.

  Never touches Supabase.

.EXAMPLE
  .\scripts\backup\restore-test.ps1
.EXAMPLE
  .\scripts\backup\restore-test.ps1 -Keep
.EXAMPLE
  .\scripts\backup\restore-test.ps1 -DumpFile "D:\old\league_2026-12-01_2000.dump"
.EXAMPLE
  .\scripts\backup\restore-test.ps1 -LocalUrl "postgresql://postgres:mypassword@localhost:5432"
#>
[CmdletBinding()]
param(
  [string]$BackupDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'crying-gents-backups'),
  [string]$DumpFile,
  [string]$LocalUrl,
  [int]$Port = 55432,
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pg-tools.ps1')

if (-not $DumpFile) {
  $latest = Get-ChildItem -Path $BackupDir -Filter 'league_*.dump' -ErrorAction SilentlyContinue |
    Sort-Object Name | Select-Object -Last 1
  if (-not $latest) { throw "No backups found in $BackupDir. Run backup-db.ps1 first." }
  $DumpFile = $latest.FullName
}
$DumpFile = (Resolve-Path $DumpFile).Path
$dumpDir = Split-Path $DumpFile -Parent
$dumpName = Split-Path $DumpFile -Leaf
$countsFile = Join-Path $dumpDir ([IO.Path]::GetFileNameWithoutExtension($dumpName) + '.counts.csv')
Write-Host "Restoring $dumpName"

$container = $null
$db = 'league_restore'

if ($LocalUrl) {
  $mode = Get-PgMode
  if ($mode -ne 'native') { throw '-LocalUrl needs the PostgreSQL 17 client tools installed (psql, pg_restore).' }
  $base = $LocalUrl.TrimEnd('/')
  $adminUrl = "$base/postgres"
  $dbUrl = "$base/$db"
  function Run([string]$Tool, [string[]]$PgArgs, [string]$Url = $dbUrl) {
    Invoke-Pg -Mode 'native' -Tool $Tool -PgArgs (@('-d', $Url) + $PgArgs)
  }
  $stubs = Join-Path $PSScriptRoot 'supabase-stubs.sql'
  $countsSql = Join-Path $PSScriptRoot 'row-counts.sql'
  $dumpArg = $DumpFile
} else {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker Desktop is not installed. Install it, or pass -LocalUrl for a Postgres server you run yourself.'
  }
  $container = 'cryinggents-restore-test'
  Invoke-Quiet { docker rm -f $container } | Out-Null
  $runArgs = @('run', '-d', '--name', $container,
    '-e', 'POSTGRES_PASSWORD=restoretest',
    '-p', "127.0.0.1:${Port}:5432",
    '-v', "${dumpDir}:/backup:ro",
    '-v', "${PSScriptRoot}:/scripts:ro",
    $script:PgImage)
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & docker @runArgs 2>&1 | Out-Null } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the Postgres container. Is Docker Desktop running?' }

  # Wait for the real server. -h 127.0.0.1 matters: during first-time init
  # the image runs a temporary server on the Unix socket only.
  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    if ((Invoke-Quiet { docker exec $container pg_isready -h 127.0.0.1 -U postgres }) -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'Postgres container did not become ready within 60 seconds.' }

  function Run([string]$Tool, [string[]]$PgArgs, [string]$Url = $db) {
    Invoke-Pg -Container $container -Tool $Tool -PgArgs (@('-h', '127.0.0.1', '-U', 'postgres', '-d', $Url) + $PgArgs)
  }
  $adminUrl = 'postgres'
  $stubs = '/scripts/supabase-stubs.sql'
  $countsSql = '/scripts/row-counts.sql'
  $dumpArg = "/backup/$dumpName"
}

$ok = $false
try {
  Run 'psql' @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', "drop database if exists $db", '-c', "create database $db") $adminUrl | Out-Null
  Run 'psql' @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', $stubs) | Out-Null
  # The dump re-creates the public schema itself.
  Run 'psql' @('-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', 'drop schema public cascade') | Out-Null
  Run 'pg_restore' @('--no-owner', '--no-privileges', '--exit-on-error', $dumpArg) | Out-Null

  $restored = @{}
  foreach ($line in (Run 'psql' @('-X', '-At', '-v', 'ON_ERROR_STOP=1', '-f', $countsSql))) {
    if ($line -match '^(\w+),(\d+)$') { $restored[$Matches[1]] = [long]$Matches[2] }
  }

  if (-not (Test-Path $countsFile)) {
    Write-Warning "No $([IO.Path]::GetFileName($countsFile)) next to the dump, so there is nothing to compare against."
    $restored.GetEnumerator() | Sort-Object Name | Format-Table @{n='Table';e={$_.Name}}, @{n='Rows';e={$_.Value}} -AutoSize
    $ok = $true
  } else {
    $rows = foreach ($r in (Import-Csv $countsFile)) {
      $got = if ($restored.ContainsKey($r.table)) { $restored[$r.table] } else { $null }
      [pscustomobject]@{
        Table    = $r.table
        Expected = [long]$r.rows
        Restored = $got
        Match    = ($got -eq [long]$r.rows)
      }
    }
    $rows | Format-Table -AutoSize
    $bad = @($rows | Where-Object { -not $_.Match })
    if ($bad.Count -eq 0) {
      $total = ($rows | Measure-Object Expected -Sum).Sum
      Write-Host "PASS  All $($rows.Count) tables match ($total rows)." -ForegroundColor Green
      $ok = $true
    } else {
      Write-Host "FAIL  $($bad.Count) table(s) don't match: $(($bad | ForEach-Object Table) -join ', ')" -ForegroundColor Red
    }
  }
}
finally {
  if ($container) {
    if ($Keep) {
      Write-Host ""
      Write-Host "Left running. Connect with:"
      Write-Host "  postgresql://postgres:restoretest@localhost:$Port/$db"
      Write-Host "Remove it when done:  docker rm -f $container"
    } else {
      Invoke-Quiet { docker rm -f $container } | Out-Null
    }
  }
}

if ($ok) { exit 0 } else { exit 1 }
```

### `scripts/backup/install-backup-task.ps1`

```powershell
<#
.SYNOPSIS
  Schedules backup-db.ps1 to run daily on this PC with Windows Task Scheduler.

.DESCRIPTION
  Creates (or replaces) a task named "Crying Gents DB Backup" that runs as
  you, daily at -At (default 8:15 PM). If the PC is off or asleep at that
  time, it runs as soon as it can afterwards. Only runs while you're
  signed in, so no password is stored.

  Remove it later with:  .\scripts\backup\install-backup-task.ps1 -Remove

.EXAMPLE
  .\scripts\backup\install-backup-task.ps1
.EXAMPLE
  .\scripts\backup\install-backup-task.ps1 -At '7:00 AM' -BackupDir "$env:OneDrive\crying-gents-backups"
#>
[CmdletBinding()]
param(
  [string]$At = '8:15 PM',
  [string]$BackupDir,
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$taskName = 'Crying Gents DB Backup'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed scheduled task '$taskName'."
  return
}

$script = (Resolve-Path (Join-Path $PSScriptRoot 'backup-db.ps1')).Path
$arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
if ($BackupDir) { $arguments += " -BackupDir `"$BackupDir`"" }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments `
  -WorkingDirectory (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal `
  -Description 'Dumps the League of Crying Gents Supabase database to a local backup folder.' -Force | Out-Null

Write-Host "Scheduled '$taskName' daily at $At."
Write-Host "Run it now to test:  Start-ScheduledTask -TaskName '$taskName'"
```

### `scripts/backup/row-counts.sql`

```sql
-- Exact row count for every table in the public schema, as "table,count".
select table_name || ',' ||
       (xpath('/row/c/text()',
              query_to_xml(format('select count(*) as c from public.%I', table_name),
                           false, true, '')))[1]::text
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
order by table_name;
```

### `scripts/backup/supabase-stubs.sql`

```sql
-- Minimal stand-ins for the Supabase pieces the league schema references,
-- so a dump of the `public` schema restores into plain Postgres.
-- Used only by restore-test.ps1; never run this against Supabase itself.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

create schema if not exists auth;
create schema if not exists extensions;

-- franchises.owner_user_id has a foreign key to auth.users(id).
create table if not exists auth.users (id uuid primary key);

-- RLS policies call these; locally everything runs as the superuser anyway.
create or replace function auth.uid() returns uuid
  language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text
  language sql stable as $$ select 'service_role'::text $$;
```

