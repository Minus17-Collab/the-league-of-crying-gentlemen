# Acceptance test 3 (plan B1): Invoke-Pg must not let native stderr abort
# the script under $ErrorActionPreference='Stop', must throw on a non-zero
# exit code with the tool's stderr in the message, and must never leak a
# postgres connection string into that message.
# Uses cmd.exe as the stub tool so no Postgres server is needed.
# Run: powershell.exe -NoProfile -File scripts\backup\tests\stderr.ps1
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'pg-tools.ps1')

# Point Invoke-Pg's native tool lookup at cmd.exe.
$script:PgBinDir = "$env:SystemRoot\System32"

$failures = @()

# stderr output with exit 0 must not throw.
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @('/c', 'echo boom 1>&2 & exit 0'))
} catch {
  $failures += "stderr under exit 0 threw: $($_.Exception.Message)"
}

# non-zero exit throws, and the stderr text reaches the message.
$threw = $false
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @('/c', 'echo boom 1>&2 & exit 3'))
} catch {
  $threw = $true
  if ($_.Exception.Message -notmatch 'boom') {
    $failures += "error message lost the stderr text: $($_.Exception.Message)"
  }
}
if (-not $threw) { $failures += 'exit 3 did not throw' }

# a connection string on stderr is redacted out of the thrown message.
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @(
    '/c', 'echo failed postgresql://user:secret@example.com/db boom 1>&2 & exit 3'))
  $failures += 'secret case did not throw'
} catch {
  $m = $_.Exception.Message
  if ($m -notmatch 'boom') { $failures += "secret case lost stderr text: $m" }
  if ($m -match 'postgresql://user:secret@' -or $m -match 'user:secret') {
    $failures += "connection string leaked into error message: $m"
  }
}

# The DB password (set via $script:PgSecret, as backup-db.ps1 does) must
# never survive in the thrown message — not raw, and not percent-encoded
# (Sekr3t%50w is 'Sekr3tPw' with 'P' encoded), because libpq errors echo
# URL fragments, not whole URLs.
$script:PgSecret = 'Sekr3tPw'
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @(
    '/c', 'echo psql: error: password Sekr3tPw rejected 1>&2 & exit 3'))
  $failures += 'raw-secret case did not throw'
} catch {
  $m = $_.Exception.Message
  if ($m -match 'Sekr3tPw' -or $m -match 'Sekr3t%50w') { $failures += "raw password leaked: $m" }
}
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @(
    '/c', 'echo psql: error: auth failed for Sekr3t%50w login 1>&2 & exit 3'))
  $failures += 'encoded-secret case did not throw'
} catch {
  $m = $_.Exception.Message
  if ($m -match 'Sekr3tPw' -or $m -match 'Sekr3t%50w') { $failures += "percent-encoded password leaked: $m" }
}

# PgSecret set the way backup-db.ps1 sets it: Split-DbUrl on a well-formed
# URL whose password carries a %40-encoded '@' (decoded: Sekr3t@w). The
# fixture echoes BOTH the decoded and the %XX form — libpq errors can
# carry either — so each assertion below can genuinely fail.
$script:PgSecret = (Split-DbUrl 'postgresql://postgres:Sekr3t%40w@db.example.com:5432/postgres').Password
if ($script:PgSecret -cne 'Sekr3t@w') { $failures += "test bug: Split-DbUrl decoded '$script:PgSecret', expected 'Sekr3t@w'" }
try {
  [void](Invoke-Pg -Mode 'native' -Tool 'cmd' -PgArgs @(
    '/c', 'echo could not translate host name "w@db.example.com" for password Sekr3t%40w Sekr3t@w 1>&2 & exit 3'))
  $failures += 'at-sign case did not throw'
} catch {
  $m = $_.Exception.Message
  if ($m -match 'Sekr3t@w' -or $m -match 'Sekr3t%40w') { $failures += "@-in-password leaked: $m" }
}
$script:PgSecret = $null

if ($failures.Count) {
  foreach ($f in $failures) { Write-Host "FAIL  $f" }
  exit 1
}
Write-Host 'PASS  stderr tolerated, non-zero throws with stderr text, connection strings redacted'
exit 0
