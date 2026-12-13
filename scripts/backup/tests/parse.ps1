# Acceptance test 1 (plan B1): every .ps1 in scripts/backup/ parses with
# zero errors under Windows PowerShell 5.1.
# Run: powershell.exe -NoProfile -File scripts\backup\tests\parse.ps1
$ErrorActionPreference = 'Stop'
$backupDir = Split-Path $PSScriptRoot -Parent   # scripts/backup

$fail = $false
$files = @(Get-ChildItem -Path $backupDir -Filter '*.ps1' -Recurse)
foreach ($f in $files) {
  $tokens = $null
  $parseErrors = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile(
    $f.FullName, [ref]$tokens, [ref]$parseErrors)
  foreach ($e in @($parseErrors)) {
    $fail = $true
    Write-Host ("FAIL  {0}:{1}  {2}" -f $f.Name, $e.Extent.StartLineNumber, $e.Message)
  }
}
if ($fail) { exit 1 }
Write-Host ("PASS  {0} scripts parse with 0 errors (PowerShell {1})" -f $files.Count, $PSVersionTable.PSVersion)
exit 0
