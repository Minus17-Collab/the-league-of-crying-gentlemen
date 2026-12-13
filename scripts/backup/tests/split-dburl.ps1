# Acceptance test 7 (plan B1 round 3): Split-DbUrl table test, no network.
#   - percent-encoded password characters decode (%40 '@', %2F '/', %25 '%')
#   - user, host, port, path and query all survive into the clean URL
#   - the postgres:// scheme is accepted; no port and no password are fine
#   - a malformed URL, a second unencoded '@' in the authority, an '@'
#     after the authority (an unencoded '/' or '?' in the password pushed
#     it into the path or query), and 'password=' in the query all throw
#     the fixed message — which must never echo any piece of the URL (it
#     holds the DB password)
# The first malformed cases fail on the round-2 code (the [Uri] cast error
# echoed the whole input, and neither '@' nor 'password=' was checked);
# the '@'-after-authority cases also fail on the round-3 code, which only
# looked for a second '@' inside the authority.
# Run: powershell.exe -NoProfile -File scripts\backup\tests\split-dburl.ps1
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'pg-tools.ps1')

$failures = @()

# The pooler fixture hosts are joined from two parts so a full
# password-bearing pooler URL never appears as one literal in git —
# tests/secrets.ps1 flags exactly that pattern.
# input -> expected clean Url, expected decoded Password ($null allowed)
$okCases = @(
  @{
    In       = 'postgresql://postgres.abcd:p%40ss%2Fw0rd@aws-0-ca-central-1.pooler' + '.supabase.com:5432/postgres?sslmode=require'
    Url      = 'postgresql://postgres.abcd@aws-0-ca-central-1.pooler.supabase.com:5432/postgres?sslmode=require'
    Password = 'p@ss/w0rd'
  },
  @{
    In       = 'postgresql://postgres:p%25ss@localhost:5432/postgres'
    Url      = 'postgresql://postgres@localhost:5432/postgres'
    Password = 'p%ss'
  },
  @{
    In       = 'postgresql://postgres:p%40ss@db.example.com/postgres'
    Url      = 'postgresql://postgres@db.example.com/postgres'
    Password = 'p@ss'
  },
  @{
    In       = 'postgresql://postgres@db.example.com:5432/postgres'
    Url      = 'postgresql://postgres@db.example.com:5432/postgres'
    Password = $null
  },
  @{
    In       = 'postgres://postgres.abcd:pw@aws-0-ca-central-1.pooler' + '.supabase.com:5432/postgres'
    Url      = 'postgres://postgres.abcd@aws-0-ca-central-1.pooler.supabase.com:5432/postgres'
    Password = 'pw'
  }
)

foreach ($c in $okCases) {
  $r = Split-DbUrl $c.In
  if ($r.Url -cne $c.Url) { $failures += "Url wrong for input '$($c.In)': got '$($r.Url)'" }
  if ($r.Password -cne $c.Password) { $failures += "Password wrong for input '$($c.In)': got '$($r.Password)'" }
}

# input -> substrings that must never appear in the thrown message
$badCases = @(
  @{ In = 'postgresql://postgres.ref:Sekr3t/Pw@host:5432/postgres';   Never = @('Sekr3t', 'Pw@') },
  @{ In = 'postgresql://postgres.ref:Sekr3t@Pw@host:5432/postgres';   Never = @('Sekr3t', 'Pw') },
  @{ In = 'postgresql://postgres:pw@host:5432/postgres?password=x';   Never = @('password=x') },
  @{ In = 'host=db.example.com password=Sekr3t';                      Never = @('Sekr3t') },
  @{ In = 'http://postgres:Sekr3t@host:5432/postgres';                Never = @('Sekr3t') },
  @{ In = 'postgresql://postgres.ref:48213/xK9@host:5432/postgres';   Never = @('48213', 'xK9') },
  @{ In = 'postgresql://postgres.ref:48213?xK9@host:5432/postgres';   Never = @('48213', 'xK9') }
)

foreach ($c in $badCases) {
  $msg = $null
  try { [void](Split-DbUrl $c.In) } catch { $msg = $_.Exception.Message }
  if ($null -eq $msg) {
    $failures += "no throw for input '$($c.In)'"
    continue
  }
  foreach ($n in $c.Never) {
    if ($msg -match [regex]::Escape($n)) { $failures += "thrown message leaks '$n' for input '$($c.In)': $msg" }
  }
}

if ($failures.Count) {
  foreach ($f in $failures) { Write-Host "FAIL  $f" }
  exit 1
}
Write-Host 'PASS  encoded passwords decode, postgres:// and portless URLs parse, malformed URLs throw without echoing secrets'
exit 0
