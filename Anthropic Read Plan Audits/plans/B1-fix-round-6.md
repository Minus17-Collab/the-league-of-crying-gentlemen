# B1 fix round 6 (from the blind verification run, docs only)

Edit only `scripts/backup/README.md` and the comment-help of `scripts/backup/restore-test.ps1` in
`.worktrees/backup-db`. No commits, no deletes, never read pgpass.conf or any .env file.

- **X1** README "Restoring for real" step 4: the psql command passes the full Session pooler URL (with password)
  on the command line. Change it to set the password via the environment and pass a URL without it:
  ```powershell
  $env:PGPASSWORD = Read-Host "Supabase database password"   # not saved anywhere
  & "C:\Program Files\PostgreSQL\17\bin\psql.exe" --dbname "<session pooler URL WITHOUT the :password part>" --single-transaction -v ON_ERROR_STOP=1 `
    -c "SET session_replication_role = replica" -c "truncate <list from the query above> cascade" -f "$env:TEMP\data.sql"
  Remove-Item Env:PGPASSWORD; Remove-Item "$env:TEMP\data.sql"
  ```
  (Keep the existing data.sql/TEMP and adjust-17 notes.)
- **X2** Same step: add "If Supabase refuses `SET session_replication_role` (it needs an elevated role), nothing has
  been changed because it is one transaction: stop and ask for help."
- **X3** restore-test.ps1 `.EXAMPLE` with `-LocalUrl "postgresql://postgres:mypassword@localhost:5432"`: change to
  `-LocalUrl "postgresql://postgres@localhost:5432"` and add a help line that the password comes from
  `%APPDATA%\postgresql\pgpass.conf`, never the URL.

Done when: parse.ps1 and secrets.ps1 pass in powershell.exe 5.1, claims released, UPDATE to Claude.
