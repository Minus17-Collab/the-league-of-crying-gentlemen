# B1 fix round 4 (from Opus 5.5 third review, `.agents/B1_review_opus_r3.md`)

Same rules as earlier rounds. Edit only `scripts/backup/**` in the ffw-backup worktree, no commits,
tests in powershell.exe 5.1. Do NOT delete tests/_r2check.ps1 (the owner decides).

- **V1 pg-tools.ps1 Split-DbUrl:** also throw `$badUrl` when an `@` appears after the authority:
  `if ($Url -match '://[^/?#]*[/?#].*@') { throw $badUrl }`. Add bad cases to tests/split-dburl.ps1:
  `postgresql://postgres.ref:48213/xK9@host:5432/postgres` and `postgresql://postgres.ref:48213?xK9@host:5432/postgres`
  -> both throw, message contains neither `48213` nor `xK9`. (Note: a legit `@` in the query, e.g. an email in
  application_name, is not supported; say so in the README's connection-string step.)
- **V2 install-backup-task.ps1:** do the drive-root check AFTER `TrimEnd('\')`: `if ($BackupDir -match '^[A-Za-z]:$')`.
- **V3 tests/stderr.ps1:** make the echoed stderr fixture contain both `Sekr3t@w` and `Sekr3t%40w`, so both
  assertions can fail.
- **V4 tests/split-dburl.ps1:** use `-cne` for the Url and Password comparisons.

Done when: all 7 tests pass in 5.1 (skip restore-local.ps1 if the run is declined; Claude re-runs it),
typecheck/lint/test pass, claims released, UPDATE to Claude listing V1-V4 and which assertions failed on round-3 code.
