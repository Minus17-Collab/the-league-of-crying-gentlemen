# Claude Code hook (SessionStart and UserPromptSubmit).
# Prints Claude's unread inbox and the current claims/locks so they land in context.
# Read only: never writes to .agents/. Uses PowerShell so it works without Python.
$ErrorActionPreference = 'SilentlyContinue'
$root   = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$inbox  = Join-Path $root '.agents\inbox\claude.md'
$claims = Join-Path $root '.agents\claims.md'

Write-Output '=== Coordination (AGENTS.md > Coordination) ==='

if (Test-Path $inbox) {
    $lines = Get-Content -LiteralPath $inbox -Encoding UTF8
    $start = [array]::IndexOf($lines, '## Unread')
    $end   = [array]::IndexOf($lines, '## Read')
    $msgs  = @()
    if ($start -ge 0 -and $end -gt $start) {
        $msgs = $lines[($start + 1)..($end - 1)] | Where-Object { $_.Trim() -ne '' }
    }
    $count = @($msgs | Where-Object { $_ -like '### `[*' }).Count
    if ($count -eq 0) {
        Write-Output 'Claude inbox: no unread messages.'
    } else {
        Write-Output "Claude inbox: $count UNREAD (handle BLOCKER first; mark handled with coord.py done --as claude <id>):"
        $msgs | ForEach-Object { Write-Output $_ }
    }
} else {
    Write-Output 'Claude inbox: .agents/inbox/claude.md missing. Run: python tools/agents/coord.py init'
}

Write-Output ''
if (Test-Path $claims) {
    Get-Content -LiteralPath $claims -Encoding UTF8 |
        Where-Object { $_ -like '## *' -or $_ -like '|*' } |
        ForEach-Object { Write-Output $_ }
} else {
    Write-Output 'claims.md missing. Run: python tools/agents/coord.py init'
}
Write-Output 'Before editing any file: python tools/agents/coord.py check --as claude <files>, then claim.'
exit 0
