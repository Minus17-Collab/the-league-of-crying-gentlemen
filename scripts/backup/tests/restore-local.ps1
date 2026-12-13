# Acceptance test 4 (plan B1 round 2): end-to-end backup and restore
# verification against the local PostgreSQL 17 server — no Supabase
# involved.
#
# Builds a database b1_src from supabase-stubs.sql + every migration in
# supabase/migrations/, inserts rows, then checks:
#   real backup-db.ps1 run     -> exit 0, one .dump + matching .counts.csv,
#                                 no .partial, and restore-test.ps1 prints
#                                 PASS  All <N> tables match
#   faithful restore           -> PASS + exit 0
#   counts file short a row    -> FAIL + exit 1   (Fix 4)
#   counts file missing        -> FAIL + exit 1   (Fix 4)
# The counts-file cases fail on the handoff code.
#
# The local server needs no password in the URL: its pgpass.conf (or
# trust auth) supplies it.
#
# Run: powershell.exe -NoProfile -File scripts\backup\tests\restore-local.ps1
param(
  [string]$LocalUrl = 'postgresql://postgres@localhost:5432'
)
$ErrorActionPreference = 'Stop'
$backupDir = Split-Path $PSScriptRoot -Parent
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $backupDir '..\..')).Path
. (Join-Path $backupDir 'pg-tools.ps1')

$mode = Get-PgMode
if ($mode -ne 'native') { throw 'Test 4 needs the PostgreSQL 17 client tools installed.' }

$base = $LocalUrl.TrimEnd('/')
$srcDb = 'b1_src'
$adminUrl = "$base/postgres"
$srcUrl = "$base/$srcDb"

$temp = Join-Path ([IO.Path]::GetTempPath()) ("b1-restore-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
$dumpPath = Join-Path $temp 'league_b1test.dump'
$countsPath = Join-Path $temp 'league_b1test.counts.csv'
$failures = @()

function SrcPsql([string[]]$PgArgs, [string]$Url = $srcUrl) {
  Invoke-Pg -Mode 'native' -Tool 'psql' -PgArgs (@('-d', $Url, '-X', '-q', '-v', 'ON_ERROR_STOP=1') + $PgArgs)
}

# Child powershell.exe calls run under EAP 'Continue': in 5.1 native stderr
# is a terminating error under 'Stop', and a noisy child would abort the
# test before the remaining cases run.
function Run-Child([string]$File, [string[]]$ScriptArgs) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $o = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $File @ScriptArgs 2>&1
    $c = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prev }
  return @{ Out = @($o | ForEach-Object { "$_" }); Code = $c }
}

try {
  # Source DB: stubs, then every migration in name order, then 3 rows.
  SrcPsql @('-c', "drop database if exists $srcDb", '-c', "create database $srcDb") $adminUrl | Out-Null
  SrcPsql @('-f', (Join-Path $backupDir 'supabase-stubs.sql')) | Out-Null
  $migrations = @(Get-ChildItem (Join-Path $repoRoot 'supabase\migrations') -Filter '*.sql' | Sort-Object Name)
  foreach ($m in $migrations) {
    SrcPsql @('-f', $m.FullName) | Out-Null
  }
  Write-Host "Applied $($migrations.Count) migrations to $srcDb"
  SrcPsql @('-c', "insert into leagues (name) values ('t1'), ('t2'), ('t3')") | Out-Null

  $restore = Join-Path $backupDir 'restore-test.ps1'
  $backupScript = Join-Path $backupDir 'backup-db.ps1'

  # 1. Real backup-db.ps1 run: the full script against b1_src, the same
  #    env-var path the scheduled job uses.
  Write-Host '--- real backup-db.ps1 run ---'
  $realDir = Join-Path $temp 'real-backup'
  $env:SUPABASE_DB_URL = $srcUrl
  try { $r = Run-Child $backupScript @('-BackupDir', $realDir) }
  finally { Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue }
  $r.Out | ForEach-Object { Write-Host $_ }
  $dumps = @(Get-ChildItem -LiteralPath $realDir -Filter 'league_*.dump' -ErrorAction SilentlyContinue)
  $csvFiles = @(Get-ChildItem -LiteralPath $realDir -Filter 'league_*.counts.csv' -ErrorAction SilentlyContinue)
  $partials = @(Get-ChildItem -LiteralPath $realDir -Filter '*.partial' -ErrorAction SilentlyContinue)
  if ($r.Code -ne 0) { $failures += "backup-db.ps1 exited $($r.Code)" }
  if ($dumps.Count -ne 1) { $failures += "expected exactly one league_*.dump, found $($dumps.Count)" }
  if ($csvFiles.Count -ne 1) { $failures += "expected exactly one league_*.counts.csv, found $($csvFiles.Count)" }
  if ($partials.Count -ne 0) { $failures += "$($partials.Count) .partial file(s) left behind" }
  if ($dumps.Count -eq 1 -and $csvFiles.Count -eq 1) {
    if ($csvFiles[0].Name -ne ($dumps[0].BaseName + '.counts.csv')) {
      $failures += "counts file '$($csvFiles[0].Name)' doesn't match dump '$($dumps[0].Name)'"
    }
    $expected = @(Import-Csv -LiteralPath $csvFiles[0].FullName).Count
    $r2 = Run-Child $restore @('-DumpFile', $dumps[0].FullName, '-LocalUrl', $LocalUrl)
    $r2.Out | ForEach-Object { Write-Host $_ }
    if ($r2.Code -ne 0) { $failures += "restore-test on the real backup exited $($r2.Code)" }
    if (-not ($r2.Out | Where-Object { $_ -match "PASS  All $expected tables match" })) {
      $failures += "real backup restore did not print 'PASS  All $expected tables match'"
    }
  }

  # Dump + counts exactly like backup-db.ps1 produces, for the failure
  # cases below.
  Invoke-Pg -Mode 'native' -Tool 'pg_dump' -PgArgs @(
    '--dbname', $srcUrl, '--format=custom', '--schema=public', '--no-owner', '--no-privileges',
    '--file', $dumpPath) | Out-Null
  $counts = @(Select-CountLines (SrcPsql @('-At', '-f', (Join-Path $backupDir 'row-counts.sql'))))
  if ($counts.Count -eq 0) { throw 'Row count query returned nothing.' }
  Set-Content -LiteralPath $countsPath -Value (@('table,rows') + $counts)

  # 2. Faithful restore -> PASS and exit 0.
  Write-Host '--- faithful restore ---'
  $r = Run-Child $restore @('-DumpFile', $dumpPath, '-LocalUrl', $LocalUrl)
  $r.Out | ForEach-Object { Write-Host $_ }
  if ($r.Code -ne 0) { $failures += "faithful restore exited $($r.Code)" }
  if (-not ($r.Out | Where-Object { $_ -match "PASS  All $($counts.Count) tables match" })) {
    $failures += 'faithful restore did not print PASS'
  }

  # 3. Counts file missing one row -> FAIL and exit 1 (the restored table
  #    that is no longer in the CSV must be flagged).
  Write-Host '--- counts file short one row ---'
  $lines = @(Get-Content -LiteralPath $countsPath)
  $dropped = $lines[1]
  Set-Content -LiteralPath $countsPath -Value @($lines | Where-Object { $_ -ne $dropped })
  $r = Run-Child $restore @('-DumpFile', $dumpPath, '-LocalUrl', $LocalUrl)
  $r.Out | ForEach-Object { Write-Host $_ }
  if ($r.Code -eq 0) { $failures += 'truncated counts file still passed' }
  if (-not ($r.Out | Where-Object { $_ -match 'FAIL' })) {
    $failures += 'truncated counts file printed no FAIL'
  }
  Set-Content -LiteralPath $countsPath -Value $lines   # restore for clarity

  # 4. No counts file at all -> FAIL + exit 1.
  Write-Host '--- counts file missing ---'
  Remove-Item -LiteralPath $countsPath
  $r = Run-Child $restore @('-DumpFile', $dumpPath, '-LocalUrl', $LocalUrl)
  $r.Out | ForEach-Object { Write-Host $_ }
  if ($r.Code -eq 0) { $failures += 'missing counts file still passed' }
  if (-not ($r.Out | Where-Object { $_ -match 'FAIL  No counts file' })) {
    $failures += 'missing counts file did not print "FAIL  No counts file"'
  }

  if ($failures.Count) {
    foreach ($f in $failures) { Write-Host "FAIL  $f" }
    exit 1
  }
  Write-Host "PASS  backup and restore verified end to end ($($counts.Count) tables)"
  exit 0
} finally {
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
  try {
    SrcPsql @('-c', "drop database if exists $srcDb", '-c', 'drop database if exists league_restore') $adminUrl | Out-Null
  } catch { }
}
