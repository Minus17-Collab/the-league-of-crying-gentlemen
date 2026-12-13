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
  .\scripts\backup\restore-test.ps1 -LocalUrl "postgresql://postgres@localhost:5432"
  The local server's password comes from %APPDATA%\postgresql\pgpass.conf,
  never the URL.
.EXAMPLE
  .\scripts\backup\restore-test.ps1 -NoCompare
#>
[CmdletBinding()]
param(
  [string]$BackupDir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'crying-gents-backups'),
  [string]$DumpFile,
  [string]$LocalUrl,
  [int]$Port = 55432,
  [switch]$Keep,
  # Just restore and list the tables; a missing .counts.csv is not a failure.
  [switch]$NoCompare
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pg-tools.ps1')

if (-not $DumpFile) {
  $latest = Get-ChildItem -LiteralPath $BackupDir -Filter 'league_*.dump' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^league_\d{4}-\d{2}-\d{2}_\d{4}\.dump$' } |
    Sort-Object Name | Select-Object -Last 1
  if (-not $latest) { throw "No backups found in $BackupDir. Run backup-db.ps1 first." }
  $DumpFile = $latest.FullName
}
$DumpFile = (Resolve-Path -LiteralPath $DumpFile).Path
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
    if ($line -notmatch '\S') { continue }
    if ($line -match '^(\w+),(\d+)$') { $restored[$Matches[1]] = [long]$Matches[2] }
    else { throw "Unexpected row-count line: $line" }
  }

  if (-not (Test-Path -LiteralPath $countsFile)) {
    $restored.GetEnumerator() | Sort-Object Name | Format-Table @{n='Table';e={$_.Name}}, @{n='Rows';e={$_.Value}} -AutoSize
    if ($NoCompare) {
      Write-Warning "No $([IO.Path]::GetFileName($countsFile)) next to the dump; -NoCompare given, nothing checked."
      $ok = $true
    } else {
      Write-Host "FAIL  No counts file next to the dump" -ForegroundColor Red
    }
  } else {
    $csvRows = @(Import-Csv -LiteralPath $countsFile)
    $csvBad = @()
    if ($csvRows.Count -eq 0) {
      $csvBad += 'counts file has a header but no data rows'
    }
    foreach ($r in $csvRows) {
      if ("$($r.rows)" -notmatch '^\d+$') { $csvBad += "bad rows value for $($r.table): '$($r.rows)'" }
    }
    $dups = @($csvRows | Group-Object table | Where-Object { $_.Count -gt 1 } | ForEach-Object Name)
    if ($dups.Count) { $csvBad += "table(s) listed twice in counts file: $($dups -join ', ')" }
    if ($csvBad.Count) {
      foreach ($b in $csvBad) { Write-Host "FAIL  $b" -ForegroundColor Red }
    } else {
      $rows = @(
        foreach ($r in $csvRows) {
          $got = if ($restored.ContainsKey($r.table)) { $restored[$r.table] } else { $null }
          [pscustomobject]@{
            Table    = $r.table
            Expected = [long]$r.rows
            Restored = $got
            Match    = ($got -eq [long]$r.rows)
          }
        }
        # A restored table that isn't in the counts file is also a mismatch:
        # the CSV and the dump no longer describe each other.
        foreach ($t in ($restored.Keys | Where-Object { $csvRows.table -notcontains $_ })) {
          [pscustomobject]@{
            Table    = $t
            Expected = $null
            Restored = $restored[$t]
            Match    = $false
          }
        })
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
