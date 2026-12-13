# Acceptance test 2 (plan B1): Invoke-Retention keeps exactly the newest
# -KeepRecent dumps plus the first dump of each month, removes the pruned
# dumps' .counts.csv sidecars, and never looks at .dump.partial files.
# Fails on the handoff code (no Invoke-Retention exists there).
# Run: powershell.exe -NoProfile -File scripts\backup\tests\retention.ps1
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'pg-tools.ps1')

$temp = Join-Path ([IO.Path]::GetTempPath()) ("b1-retention-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null

try {
  # 40 dumps: Oct 1-10, Nov 1-15, Dec 1-15. Names sort chronologically.
  $names = @()
  foreach ($m in @(@(10, 10), @(11, 15), @(12, 15))) {
    for ($d = 1; $d -le $m[1]; $d++) {
      $names += 'league_2026-{0:d2}-{1:d2}_2015.dump' -f $m[0], $d
    }
  }
  if ($names.Count -ne 40) { throw "test bug: built $($names.Count) names" }
  foreach ($n in $names) {
    Set-Content -Path (Join-Path $temp $n) -Value ('x' * 1024)
    Set-Content -Path (Join-Path $temp ($n -replace '\.dump$', '.counts.csv')) -Value "table,rows`r`nleagues,3"
  }
  # Interrupted runs leave .partial files; retention must ignore them
  # entirely (not count them as the newest dumps, not delete them).
  Set-Content -Path (Join-Path $temp 'league_2026-12-16_2015.dump.partial') -Value ('x' * 1024)
  Set-Content -Path (Join-Path $temp 'league_2026-12-17_2015.dump.partial') -Value ('x' * 1024)

  $pruned = @(Invoke-Retention -BackupDir $temp -KeepRecent 14)

  $kept = @(Get-ChildItem $temp -Filter 'league_*.dump' | ForEach-Object Name | Sort-Object)

  $expected = @(@($names | Select-Object -Last 14) +
    @('league_2026-10-01_2015.dump', 'league_2026-11-01_2015.dump', 'league_2026-12-01_2015.dump') |
    Sort-Object -Unique)

  $failures = @()
  if (Compare-Object $kept $expected) {
    $failures += "kept set wrong:`n  kept:     $($kept -join ' ')`n  expected: $($expected -join ' ')"
  }
  $expectedPruned = @($names | Where-Object { $expected -notcontains $_ } | Sort-Object)
  if (Compare-Object @($pruned | Sort-Object) $expectedPruned) {
    $failures += "returned pruned list wrong: $($pruned -join ' ')"
  }
  foreach ($n in $expected) {
    if (-not (Test-Path (Join-Path $temp ($n -replace '\.dump$', '.counts.csv')))) {
      $failures += "counts.csv missing for kept dump $n"
    }
  }
  foreach ($n in $expectedPruned) {
    if (Test-Path (Join-Path $temp ($n -replace '\.dump$', '.counts.csv'))) {
      $failures += "counts.csv still present for pruned dump $n"
    }
  }
  foreach ($n in @('league_2026-12-16_2015.dump.partial', 'league_2026-12-17_2015.dump.partial')) {
    if (-not (Test-Path (Join-Path $temp $n))) { $failures += "partial file was removed: $n" }
  }

  if ($failures.Count) {
    foreach ($f in $failures) { Write-Host "FAIL  $f" }
    exit 1
  }
  Write-Host ("PASS  kept {0} of 40 (newest 14 + first of Oct/Nov/Dec), pruned {1}, partials untouched" -f $kept.Count, $pruned.Count)
  exit 0
} finally {
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
}
