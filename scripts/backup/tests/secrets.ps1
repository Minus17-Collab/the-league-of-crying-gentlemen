# Acceptance test 5 (plan B1 round 2): nothing secret or generated leaks
# into git. Every file git can see — tracked, staged, or untracked but not
# ignored — is checked:
#   by NAME against .env.backup.local, *.dump, *.counts.csv,
#     *.dump.partial and data.sql anywhere in the repo
#   by CONTENT for a pooler.supabase.com:<port> URL whose password part
#     isn't the [YOUR-PASSWORD] placeholder
# Ignored files are never listed and never opened, so a real
# .env.backup.local sitting in the repo root on the owner's PC (it belongs
# there; it's gitignored) is neither flagged nor read.
# Run: powershell.exe -NoProfile -File scripts\backup\tests\secrets.ps1
$ErrorActionPreference = 'Stop'

# Native stderr under 'Stop' is a terminating error in 5.1, and git may
# warn to stderr on a healthy run; wrap the git calls.
$ErrorActionPreference = 'Continue'
$repoRoot = (& git -C $PSScriptRoot rev-parse --show-toplevel 2>$null) -replace '/', '\'
$files = @(& git -C $repoRoot ls-files --cached --others --exclude-standard 2>$null)
$ErrorActionPreference = 'Stop'
if (-not $repoRoot -or -not (Test-Path -LiteralPath $repoRoot)) {
  Write-Host 'FAIL  git rev-parse --show-toplevel found no repo root'
  exit 1
}
$failures = @()

# 1. Forbidden file names anywhere git can see them.
$namePats = @('(^|/)\.env\.backup\.local$', '\.dump$', '\.counts\.csv$', '\.dump\.partial$', '(^|/)data\.sql$')
foreach ($f in $files) {
  foreach ($p in $namePats) {
    if ($f -match $p) { $failures += "forbidden file name visible to git: $f"; break }
  }
}

# 2. A pooler URL whose password part isn't the [YOUR-PASSWORD]
#    placeholder.
$pat = 'postgres(?:ql)?://[^:\s"'']+:([^@\s"'']+)@[^\s"'']*pooler\.supabase\.com:\d+'
foreach ($f in $files) {
  $full = Join-Path $repoRoot ($f -replace '/', '\')
  if (-not (Test-Path -LiteralPath $full)) { continue }
  if ((Get-Item -LiteralPath $full).Length -gt 1MB) { continue }
  $hits = @(Select-String -LiteralPath $full -Pattern $pat -AllMatches -ErrorAction SilentlyContinue)
  foreach ($h in $hits) {
    foreach ($m in $h.Matches) {
      if ($m.Groups[1].Value -ne '[YOUR-PASSWORD]') {
        $failures += "pooler URL with a real password in ${f}:$($h.LineNumber)"
      }
    }
  }
}

if ($failures.Count) {
  foreach ($f in $failures) { Write-Host "FAIL  $f" }
  exit 1
}
Write-Host 'PASS  no pooler passwords, no .env.backup.local/dump/counts/partial/data.sql names in git'
exit 0
