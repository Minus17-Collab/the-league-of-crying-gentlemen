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

$script = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'backup-db.ps1')).Path
$arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
if ($BackupDir) {
  # Resolve to an absolute path: the scheduled task's working directory is
  # the repo root, so a relative path would silently put backups inside the
  # repo, and a trailing '\' would escape the closing quote on the command
  # line. A bare drive root is refused outright — trimmed, 'C:\' (or
  # 'C:\\') becomes 'C:', which is drive-relative and resolves against the
  # task's working directory — and so is anything inside the repo. The
  # root check runs after TrimEnd so a multi-slash root can't slip past it.
  $BackupDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupDir)
  $BackupDir = $BackupDir.TrimEnd('\')
  if ($BackupDir -match '^[A-Za-z]:$') {
    throw "-BackupDir must be a folder, not a drive root ('$BackupDir')."
  }
  $repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path.TrimEnd('\')
  if ($BackupDir -eq $repoRoot -or $BackupDir.StartsWith("$repoRoot\", [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "-BackupDir must be outside the repo; '$BackupDir' is inside $repoRoot."
  }
  $arguments += " -BackupDir `"$BackupDir`""
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments `
  -WorkingDirectory (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal `
  -Description 'Dumps the League of Crying Gents Supabase database to a local backup folder.' -Force | Out-Null

Write-Host "Scheduled '$taskName' daily at $At."
Write-Host "Run it now to test:  Start-ScheduledTask -TaskName '$taskName'"
