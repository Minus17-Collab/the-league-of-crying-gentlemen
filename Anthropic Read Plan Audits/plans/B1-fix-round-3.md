# B1 fix round 3 (from Opus 5.5 second review, `.agents/B1_review_opus_r2.md`)

Same rules as B1 and round 2: edit only `scripts/backup/**` in `C:\Users\MinusPC\CascadeProjects\ffw-backup`,
check/claim first, no commits, never read pgpass.conf or any .env file, run tests with `powershell.exe` 5.1.
Each new assertion must fail on the current (round-2) code; say which ones did.

## Scripts (pg-tools.ps1 Split-DbUrl and backup-db.ps1)

- **S1 (bug) A malformed URL leaks the whole password.** `[Uri]` cast errors echo the input. Use
  `[Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$u)` and check scheme `^postgres(ql)?$`. On failure throw
  `SUPABASE_DB_URL is not a valid postgresql:// URL (percent-encode special characters in the password).`
  No thrown message anywhere in Split-DbUrl may include `$Url` or any part of it.
- **S2 Unencoded `@` in the password.** Before parsing, take the authority (text after `://` up to the first `/`, `?`
  or `#`). If it contains more than one `@`, throw the same message as S1 (no echo).
- **S3 `password=` in the query string.** Throw (same style, no echo) if the query matches `(^|[?&])password=`.
  README: only the URL form is accepted.
- **S4 Atomic claim of the stamp.** Right after the R5 existence checks:
  `[IO.File]::Open($partialPath, 'CreateNew').Dispose()` and only then `$owned = $true`. On the retry path,
  do not delete the partial (pg_dump --file overwrites it).
- **S5 Restore the caller's PGPASSWORD.** Save `$env:PGPASSWORD` at start; in `finally` restore it, or remove it
  if it was unset.
- **S6** Move the `$total` sum and the dump-size `Get-Item` inside the inner try (after promotion), so a OneDrive
  lock there can't turn a good backup into FAILED.
- **S7 install-backup-task.ps1:** refuse a drive root (`'^[A-Za-z]:\\?$'` after resolving) with a clear message.

## Tests

- **U1 new tests/split-dburl.ps1** (table test, no network):
  - `postgresql://postgres.abcd:p%40ss%2Fw0rd@aws-0-ca-central-1.pooler.supabase.com:5432/postgres?sslmode=require`
    -> Url `postgresql://postgres.abcd@aws-0-ca-central-1.pooler.supabase.com:5432/postgres?sslmode=require`, Password `p@ss/w0rd`
  - `%25` in the password -> `%` decoded; no port -> Url has no `:port`; no password -> Password `$null`
  - `postgres://` scheme accepted
  - malformed `postgresql://postgres.ref:Sekr3t/Pw@host:5432/postgres` -> throws, message contains neither `Sekr3t` nor `Pw@`
  - two `@` (`postgres.ref:Sekr3t@Pw@host:5432/postgres`) -> throws, no `Sekr3t`/`Pw` in message
  - `?password=x` -> throws
- **U2 backup-failures.ps1:** add the `Sekr3t/Pw` malformed-URL run (assert `Sekr3t` nowhere in backup.log or
  console). In the collision case also pre-create `league_<stamp>.counts.csv` and assert it's byte-for-byte untouched.
  Count FAILED with `-cmatch '  FAILED  '`, and assert every backup.log line matches
  `^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}  ` (one-line entries, R8).
- **U3 stderr.ps1:** replace the `@` case so `PgSecret` comes from `Split-DbUrl` on a real well-formed URL with a
  `%40`-encoded `@` in the password, and assert neither the decoded nor encoded form survives. Fix the comment.

## Done when

All 7 tests pass in 5.1 (real output), `pnpm typecheck && pnpm lint && pnpm test` pass, claims released, UPDATE to
Claude item by item (S1-S7, U1-U3) with which new assertions failed on round-2 code.
