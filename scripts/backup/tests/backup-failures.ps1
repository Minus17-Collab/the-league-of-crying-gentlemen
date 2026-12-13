# Acceptance test 6 (plan B1 round 3): backup-db.ps1 failure modes.
#   - Database that doesn't exist -> exit 1, exactly one FAILED line in
#     backup.log, and the URL's password (raw or percent-encoded) nowhere
#     in the log or the console output. No .partial, .dump or .counts.csv
#     left behind.
#   - A malformed SUPABASE_DB_URL (unencoded '/' in the password) -> the
#     fixed parse message, and 'Sekr3t' nowhere in the log or console.
#     Fails on round-2 code, whose [Uri] cast error echoed the whole URL.
#   - A league_<stamp>.dump already existing for the current minute -> the
#     "already exists" message, and the pre-existing .dump and .counts.csv
#     untouched byte-for-byte (they are not this run's to delete).
#   - Every backup.log line is a one-line 'timestamp  message' entry (R8).
# Run: powershell.exe -NoProfile -File scripts\backup\tests\backup-failures.ps1
$ErrorActionPreference = 'Stop'
$backupDir = Split-Path $PSScriptRoot -Parent
$backupScript = Join-Path $backupDir 'backup-db.ps1'
$failures = @()

$temp = Join-Path ([IO.Path]::GetTempPath()) ("b1-failures-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null

# EAP 'Continue' around the child: in 5.1 native stderr is a terminating
# error under 'Stop', and a noisy child would abort the remaining cases.
function Run-Backup([string]$Dir) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $o = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $backupScript -BackupDir $Dir 2>&1
    $c = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prev }
  return @{ Out = @($o | ForEach-Object { "$_" }); Code = $c }
}

# Every non-empty line must be a one-line 'yyyy-MM-dd HH:mm:ss  message'
# entry — a continuation line means an error spilled across lines (R8).
function Assert-LogFormat([string]$LogText, [string]$Label) {
  foreach ($line in ($LogText -split "`r?`n")) {
    if ($line -match '\S' -and $line -notmatch '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}  ') {
      $script:failures += "${Label}: backup.log line is not a one-line timestamped entry: $line"
    }
  }
}

try {
  # 1. Missing database ---------------------------------------------------
  Write-Host '--- missing database ---'
  $dir1 = Join-Path $temp 'missing-db'
  $env:SUPABASE_DB_URL = 'postgresql://postgres:Sekr3tPw@localhost:5432/b1_missing'
  try { $r = Run-Backup $dir1 } finally { Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue }
  $r.Out | ForEach-Object { Write-Host $_ }
  $logFile = Join-Path $dir1 'backup.log'
  $log = ''
  if (Test-Path -LiteralPath $logFile) { $log = Get-Content -LiteralPath $logFile -Raw }
  $console = $r.Out -join "`n"
  if ($r.Code -ne 1) { $failures += "missing-db run exited $($r.Code), expected 1" }
  $failedLines = @(($log -split "`r?`n") | Where-Object { $_ -cmatch '  FAILED  ' })
  if ($failedLines.Count -ne 1) { $failures += "expected exactly one FAILED line in backup.log, found $($failedLines.Count)" }
  Assert-LogFormat $log 'missing-db'
  foreach ($secret in @('Sekr3tPw', 'Sekr3t%50w')) {
    if ($log -match [regex]::Escape($secret)) { $failures += "password '$secret' leaked into backup.log" }
    if ($console -match [regex]::Escape($secret)) { $failures += "password '$secret' leaked into console output" }
  }
  foreach ($pat in @('*.partial', 'league_*.dump', 'league_*.counts.csv')) {
    if (@(Get-ChildItem -LiteralPath $dir1 -Filter $pat -ErrorAction SilentlyContinue).Count -gt 0) {
      $failures += "$pat left behind in the backup dir"
    }
  }

  # 2. Malformed URL — an unencoded '/' in the password breaks the parse.
  #    The thrown message must be the fixed one: the old [Uri] cast error
  #    echoed the whole URL, password included.
  Write-Host '--- malformed URL ---'
  $dir2 = Join-Path $temp 'malformed-url'
  $env:SUPABASE_DB_URL = 'postgresql://postgres.ref:Sekr3t/Pw@localhost:5432/b1_missing'
  try { $r = Run-Backup $dir2 } finally { Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue }
  $r.Out | ForEach-Object { Write-Host $_ }
  $logFile = Join-Path $dir2 'backup.log'
  $log = ''
  if (Test-Path -LiteralPath $logFile) { $log = Get-Content -LiteralPath $logFile -Raw }
  $console = $r.Out -join "`n"
  if ($r.Code -ne 1) { $failures += "malformed-url run exited $($r.Code), expected 1" }
  if ($log -notmatch [regex]::Escape('FAILED  SUPABASE_DB_URL is not a valid postgresql:// URL')) {
    $failures += 'malformed-url run did not log the fixed parse message'
  }
  Assert-LogFormat $log 'malformed-url'
  foreach ($secret in @('Sekr3t', 'Sekr3t%2FPw')) {
    if ($log -match [regex]::Escape($secret)) { $failures += "password fragment '$secret' leaked into backup.log" }
    if ($console -match [regex]::Escape($secret)) { $failures += "password fragment '$secret' leaked into console output" }
  }

  # 3. Same-minute collision ----------------------------------------------
  Write-Host '--- same-minute collision ---'
  $dir3 = Join-Path $temp 'collision'
  New-Item -ItemType Directory -Path $dir3 | Out-Null
  # The child stamps its own minute; cover this one and the next so a slow
  # start can't slip past the check. The .counts.csv belongs to the same
  # imaginary earlier run and must survive byte-for-byte.
  $stamps = @((Get-Date), (Get-Date).AddMinutes(1)) | ForEach-Object { $_.ToString('yyyy-MM-dd_HHmm') }
  $countsContent = "table,rows`r`nleagues,3`r`n"
  foreach ($s in $stamps) {
    [IO.File]::WriteAllText((Join-Path $dir3 "league_$s.dump"), 'keep me')
    [IO.File]::WriteAllText((Join-Path $dir3 "league_$s.counts.csv"), $countsContent)
  }
  $env:SUPABASE_DB_URL = 'postgresql://postgres:Sekr3tPw@localhost:5432/b1_missing'
  try { $r = Run-Backup $dir3 } finally { Remove-Item Env:SUPABASE_DB_URL -ErrorAction SilentlyContinue }
  $r.Out | ForEach-Object { Write-Host $_ }
  $logFile = Join-Path $dir3 'backup.log'
  $log = ''
  if (Test-Path -LiteralPath $logFile) { $log = Get-Content -LiteralPath $logFile -Raw }
  Assert-LogFormat $log 'collision'
  if ($r.Code -ne 1) { $failures += "collision run exited $($r.Code), expected 1" }
  if (-not ($r.Out | Where-Object { $_ -match 'already exists; wait a minute and retry' })) {
    $failures += 'no "already exists" message for the same-minute collision'
  }
  foreach ($s in $stamps) {
    $pre = Join-Path $dir3 "league_$s.dump"
    if (-not (Test-Path -LiteralPath $pre)) {
      $failures += "pre-existing league_$s.dump was deleted"
    } elseif ([IO.File]::ReadAllText($pre) -ne 'keep me') {
      $failures += "pre-existing league_$s.dump was modified"
    }
    $preCsv = Join-Path $dir3 "league_$s.counts.csv"
    if (-not (Test-Path -LiteralPath $preCsv)) {
      $failures += "pre-existing league_$s.counts.csv was deleted"
    } elseif ([IO.File]::ReadAllText($preCsv) -ne $countsContent) {
      $failures += "pre-existing league_$s.counts.csv was modified"
    }
  }

  if ($failures.Count) {
    foreach ($f in $failures) { Write-Host "FAIL  $f" }
    exit 1
  }
  Write-Host 'PASS  missing-db and malformed-url runs failed cleanly with no password leak; collision run left the existing dump and counts alone'
  exit 0
} finally {
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
}
