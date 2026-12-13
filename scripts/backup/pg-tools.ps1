# Shared helpers for backup-db.ps1 and restore-test.ps1.
# Finds the Postgres client tools (native install or Docker) and runs them.

$script:PgImage = 'postgres:17'
$script:PgBinDir = $null
# Decoded DB password, set by backup-db.ps1 so Invoke-Pg can scrub it —
# raw and in percent-encoded forms — out of any error text it throws.
$script:PgSecret = $null

function Get-DbUrl([string]$EnvFile) {
  if ($env:SUPABASE_DB_URL) { return $env:SUPABASE_DB_URL }
  if (Test-Path -LiteralPath $EnvFile) {
    foreach ($line in Get-Content -LiteralPath $EnvFile) {
      if ($line -match '^\s*SUPABASE_DB_URL\s*=\s*(.+?)\s*$') {
        $value = $Matches[1].Trim('"').Trim("'")
        if ($value) { return $value }
      }
    }
  }
  throw "No SUPABASE_DB_URL found. Copy scripts/backup/backup.env.example to .env.backup.local in the repo root and paste in the Session pooler connection string."
}

# Splits a postgres connection URL into the URL with its password removed
# and the decoded password. Keeps user, host, port, database and query.
# Every failure throws the same fixed message: no thrown text may include
# $Url or a piece of it — it holds the DB password, and the outer catch in
# backup-db.ps1 writes thrown messages to backup.log unscrubbed.
function Split-DbUrl([string]$Url) {
  $badUrl = 'SUPABASE_DB_URL is not a valid postgresql:// URL (percent-encode special characters in the password).'

  # An unencoded '@' in the password splits the authority at the wrong '@'
  # (the host becomes 'pw@host'), and libpq's "could not translate host
  # name" error then echoes the password's tail. Refuse it before parsing.
  $authority = ''
  if ($Url -match '://([^/?#]*)') { $authority = $Matches[1] }
  if ($authority.Split('@').Count -gt 2) { throw $badUrl }

  # The same mistake one delimiter later: an unencoded '/' or '?' in the
  # password ends the authority early, so the '@' meant to close it lands
  # in the path or query. Refuse that too — a literal '@' in the query
  # (e.g. an email in application_name) is not supported; percent-encode it.
  if ($Url -match '://[^/?#]*[/?#].*@') { throw $badUrl }

  # '[Uri]$Url' throws a cast error that echoes the whole input, so parse
  # with TryCreate. Old .NET Framework builds can pass TryCreate yet throw
  # on property access (e.g. a bad port), so the reads stay inside the try.
  $u = $null
  $parts = $null
  try {
    if ([Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$u) -and $u.Scheme -match '^postgres(ql)?$') {
      $parts = @{
        Scheme = $u.Scheme; UserInfo = $u.UserInfo; Host = $u.Host
        Port = $u.Port; Path = $u.AbsolutePath; Query = $u.Query
      }
    }
  } catch { $parts = $null }
  if (-not $parts) { throw $badUrl }

  # 'password=' in the query (a keyword/value-string leftover) would reach
  # libpq's command line unscrubbed; only the user:pw@host URL form works.
  if ($parts.Query -match '(^|[?&])password=') { throw $badUrl }

  $password = $null
  if ($parts.UserInfo -match ':(.*)$') {
    $password = [Uri]::UnescapeDataString($Matches[1])
  }
  $user = ($parts.UserInfo -split ':', 2)[0]
  $auth = if ($user) { "$user@" } else { '' }
  $port = if ($parts.Port -ge 0) { ":$($parts.Port)" } else { '' }
  $clean = '{0}://{1}{2}{3}{4}{5}' -f $parts.Scheme, $auth, $parts.Host, $port, $parts.Path, $parts.Query
  return @{ Url = $clean; Password = $password }
}

# Keeps the non-empty lines of row-counts.sql output, or throws on one
# that isn't 'table,<digits>' — a table whose name doesn't match \w+
# (quoted/mixed-case, hyphen) must never be silently dropped.
function Select-CountLines([string[]]$Lines) {
  $kept = @($Lines | Where-Object { $_ -match '\S' })
  foreach ($l in $kept) {
    if ($l -notmatch '^\w+,\d+$') { throw "Unexpected row-count line: $l" }
  }
  return $kept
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
  # The [int] sort throws on a folder whose name isn't a bare version number.
  $candidates += Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.Directory.Parent.Name -match '^\d+$' } |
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
# tool's stderr — collapsed to one line — if it exits non-zero.
function Invoke-Pg([string]$Mode, [string]$Tool, [string[]]$PgArgs, [string]$MountDir, [string]$ScriptsDir, [string]$Container) {
  $errFile = [IO.Path]::GetTempFileName()
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'   # native stderr must not abort PowerShell 5.1
  $code = 0
  try {
    if ($Container) {
      $out = & docker @(@('exec', $Container, $Tool) + $PgArgs) 2> $errFile
    } elseif ($Mode -eq 'docker') {
      # '-e PGPASSWORD' (name only) makes docker copy it from our environment.
      $dockerArgs = @('run', '--rm', '-e', 'PGPASSWORD')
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
    # 5.1 decorates redirected native stderr with its own record lines
    # (location "At ...:NN char:NN", "+ <source>", "+ ~~~", CategoryInfo,
    # FullyQualifiedErrorId); drop those so the real stderr survives.
    $errLines = @(Get-Content -LiteralPath $errFile -ErrorAction SilentlyContinue |
      Where-Object { $_ -notmatch '^\s*(At line:|At .+:\d+ char:\d+\s*$|\+ )' })
    Remove-Item -LiteralPath $errFile -ErrorAction SilentlyContinue
  }
  if ($code -ne 0) {
    $err = (($errLines -join ' ') -replace '\s+', ' ')
    # Never echo the connection string (it contains the DB password).
    $msg = "$Tool exited with code $code. $err" -replace 'postgres(ql)?://[^\s"]+', 'postgresql://***'
    # Scrub the password itself too: a bare "password X" line, or a
    # percent-encoded fragment (%50 for 'P', %40 for '@') left over after
    # a mangled URL, both survive the URL regex. Match each character of
    # the secret literally or as its %XX byte.
    if ($script:PgSecret) {
      $pat = (($script:PgSecret.ToCharArray() | ForEach-Object {
        $c = [int][char]$_
        if ($c -lt 128) { '(?:{0}|%{1:X2})' -f [regex]::Escape([char]$c), $c } else { [regex]::Escape([char]$c) }
      }) -join '')
      $msg = $msg -replace "(?i)$pat", '***'
    }
    throw $msg.Trim()
  }
  return $out
}

# Retention: keep the newest $KeepRecent dumps plus the first dump of each
# month (kept forever as a monthly snapshot). Deletes the pruned dumps'
# .counts.csv sidecars. league_*.dump.partial files are in-progress dumps
# and are ignored. Returns the names of the dumps it pruned.
function Invoke-Retention([string]$BackupDir, [int]$KeepRecent) {
  $dumps = Get-ChildItem -LiteralPath $BackupDir -Filter 'league_*.dump' |
    Where-Object { $_.Name -match '^league_\d{4}-\d{2}-\d{2}_\d{4}\.dump$' } |
    Sort-Object Name
  $monthly = $dumps | Group-Object { $_.Name.Substring(7, 7) } | ForEach-Object { $_.Group[0].Name }
  $recent = $dumps | Select-Object -Last $KeepRecent | ForEach-Object { $_.Name }
  $pruned = @()
  foreach ($d in $dumps) {
    if ($recent -contains $d.Name -or $monthly -contains $d.Name) { continue }
    Remove-Item -LiteralPath $d.FullName
    $csv = Join-Path $BackupDir ($d.BaseName + '.counts.csv')
    if (Test-Path -LiteralPath $csv) { Remove-Item -LiteralPath $csv }
    $pruned += $d.Name
  }
  return $pruned
}
