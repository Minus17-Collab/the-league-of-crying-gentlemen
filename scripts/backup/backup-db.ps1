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
  (postgres:17 image). Nothing is written to Supabase. The database
  password is pulled out of SUPABASE_DB_URL and passed to the pg tools
  through PGPASSWORD, so it never appears on a command line.

.EXAMPLE
  .\scripts\backup\backup-db.ps1
.EXAMPLE
  .\scripts\backup\backup-db.ps1 -BackupDir "$env:OneDrive\crying-gents-backups"
#>
[CmdletBinding()]
param(
  [string]$BackupDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'crying-gents-backups'),
  # Default resolved below: $PSScriptRoot is empty during param binding.
  [string]$EnvFile,
  [ValidateRange(1, 1000)]
  [int]$KeepRecent = 14
)

$ErrorActionPreference = 'Stop'
if (-not $EnvFile) { $EnvFile = Join-Path $PSScriptRoot '..\..\.env.backup.local' }
. (Join-Path $PSScriptRoot 'pg-tools.ps1')

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$BackupDir = (Resolve-Path -LiteralPath $BackupDir).Path
$logFile = Join-Path $BackupDir 'backup.log'

function Write-Log([string]$msg) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  Add-Content -LiteralPath $logFile -Value $line
}

$partialPath = $null
$countsPath = $null
$owned = $false      # this run's stamp is clear; files at its paths are ours
$promoted = $false   # partial renamed to .dump; no longer this run's to delete
$exitCode = 0
# Run interactively the script shares the caller's process: save any
# PGPASSWORD they had set so finally can hand it back.
$prevPgPw = $env:PGPASSWORD

# A crashed or killed run leaves its .partial behind and retention ignores
# them on purpose; scrub ones older than a day (a younger one may belong
# to a run still in progress).
Get-ChildItem -LiteralPath $BackupDir -Filter 'league_*.dump.partial' -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } |
  ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -ErrorAction SilentlyContinue -ErrorVariable rmErr
    if (-not $rmErr) { Write-Log "Removed stale partial $($_.Name)" }
  }

try {
  # The password never goes on a pg tool's command line: it comes out of
  # the URL here and travels in PGPASSWORD, which libpq and docker pick up.
  $split = Split-DbUrl (Get-DbUrl -EnvFile $EnvFile)
  $script:PgSecret = $split.Password
  if ($split.Password) {
    $env:PGPASSWORD = $split.Password
  } else {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  }
  $dbUrl = $split.Url
  $mode = Get-PgMode
  Write-Log "Starting backup (using $mode) -> $BackupDir"

  $stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
  $dumpName = "league_$stamp.dump"
  $countsName = "league_$stamp.counts.csv"
  # Dump to .partial; it only becomes a .dump after every check passes, so
  # a failed run never counts as the "latest" backup.
  $partialName = "$dumpName.partial"
  $partialPath = Join-Path $BackupDir $partialName
  $dumpPath = Join-Path $BackupDir $dumpName
  $countsPath = Join-Path $BackupDir $countsName

  # Two runs in the same minute collide on these names. Files already here
  # belong to the other run, so fail before touching anything — then claim
  # the stamp atomically, because a side-by-side run passes the checks in
  # the same window and only the first CreateNew wins. pg_dump --file
  # overwrites the placeholder when the real dump starts.
  if ((Test-Path -LiteralPath $dumpPath) -or (Test-Path -LiteralPath $partialPath) -or (Test-Path -LiteralPath $countsPath)) {
    throw "A backup named $dumpName already exists; wait a minute and retry."
  }
  try {
    [IO.File]::Open($partialPath, 'CreateNew').Dispose()
  } catch [System.IO.IOException] {
    throw "A backup named $dumpName already exists; wait a minute and retry."
  }
  $owned = $true

  # Row counts run before AND after the dump: if a sync lands in between,
  # the counts file would not describe the dump, so retry once then fail.
  $counts = $null
  foreach ($attempt in 1..2) {
    $before = Invoke-Pg -Mode $mode -Tool 'psql' -MountDir $BackupDir -ScriptsDir $PSScriptRoot -PgArgs @(
      '--dbname', $dbUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1',
      '-f', (Get-PgPath -Mode $mode -ScriptsDir $PSScriptRoot -Name 'row-counts.sql' -FromScripts)
    )
    $before = @(Select-CountLines $before)
    if ($before.Count -eq 0) { throw 'Row count query returned nothing.' }

    # Dump the public schema. --no-owner/--no-privileges keep it restorable
    # into a plain Postgres that doesn't have Supabase's roles.
    Invoke-Pg -Mode $mode -Tool 'pg_dump' -MountDir $BackupDir -PgArgs @(
      '--dbname', $dbUrl, '--format=custom', '--schema=public', '--no-owner', '--no-privileges',
      '--file', (Get-PgPath -Mode $mode -MountDir $BackupDir -Name $partialName)
    ) | Out-Null

    $after = Invoke-Pg -Mode $mode -Tool 'psql' -MountDir $BackupDir -ScriptsDir $PSScriptRoot -PgArgs @(
      '--dbname', $dbUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1',
      '-f', (Get-PgPath -Mode $mode -ScriptsDir $PSScriptRoot -Name 'row-counts.sql' -FromScripts)
    )
    $after = @(Select-CountLines $after)
    if ($after.Count -eq 0) { throw 'Row count query returned nothing.' }

    if (Compare-Object $before $after) {
      if ($attempt -eq 2) { throw 'Table row counts changed during backup on both attempts.' }
      # The partial stays put: deleting it would reopen the same-minute
      # race, and pg_dump --file overwrites it on the next attempt anyway.
      Write-Log 'Data changed during backup, retrying'
      continue
    }
    $counts = $after
    break
  }

  # Size check, then confirm the dump is a readable archive with table data.
  if (-not (Test-Path -LiteralPath $partialPath) -or (Get-Item -LiteralPath $partialPath).Length -lt 1024) {
    throw "Dump file is missing or suspiciously small: $partialPath"
  }
  $toc = Invoke-Pg -Mode $mode -Tool 'pg_restore' -MountDir $BackupDir -PgArgs @(
    '--list', (Get-PgPath -Mode $mode -MountDir $BackupDir -Name $partialName)
  )
  $dataEntries = @($toc | Where-Object { $_ -match 'TABLE DATA' }).Count
  if ($dataEntries -lt $counts.Count) {
    throw "Dump lists $dataEntries tables of data but the database has $($counts.Count) tables."
  }

  # All checks passed: write the counts file, then promote the partial to
  # .dump as the LAST step that can fail. After this the files are a real
  # backup, not this run's litter.
  Set-Content -LiteralPath $countsPath -Value (@('table,rows') + $counts)
  Move-Item -LiteralPath $partialPath -Destination $dumpPath
  $promoted = $true

  # Everything from here is housekeeping on a finished backup — a failure
  # (say OneDrive briefly locking the just-renamed dump while its size is
  # read) must not log FAILED on a good backup, so it all sits inside one
  # try/catch with its own message.
  try {
    $total = ($counts | ForEach-Object { [long]($_ -split ',')[1] } | Measure-Object -Sum).Sum
    $sizeKb = [math]::Round((Get-Item -LiteralPath $dumpPath).Length / 1KB)
    Write-Log "OK  $dumpName  ($sizeKb KB, $($counts.Count) tables, $total rows)"
    # Retention: newest $KeepRecent + first backup of each month.
    foreach ($pruned in (Invoke-Retention -BackupDir $BackupDir -KeepRecent $KeepRecent)) {
      Write-Log "Pruned $pruned"
    }
  } catch {
    Write-Log "Post-dump step failed: $($_.Exception.Message)"
  }
}
catch {
  Write-Log "FAILED  $($_.Exception.Message)"
  $exitCode = 1
}
finally {
  if ($owned -and -not $promoted) {
    Remove-Item -LiteralPath $partialPath -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $countsPath -ErrorAction SilentlyContinue
  }
  if ($null -eq $prevPgPw) {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  } else {
    $env:PGPASSWORD = $prevPgPw
  }
}
exit $exitCode
