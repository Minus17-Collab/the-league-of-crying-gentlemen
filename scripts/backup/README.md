# Local database backups

Scripts that back up the Supabase database to your PC and prove the
backups restore. Supabase's free plan keeps no backups you can restore
from, so these are the only copies outside Supabase itself.

| File | What it does |
|---|---|
| `backup-db.ps1` | Dumps the `public` schema to `Documents\crying-gents-backups\league_<date>_<time>.dump`, saves exact row counts next to it, checks the dump is readable, prunes old copies. The DB password travels in `PGPASSWORD`, never on a command line |
| `restore-test.ps1` | Restores a dump into a throwaway local Postgres and checks every table's row count matches. `-Keep` leaves it running so you can query it |
| `install-backup-task.ps1` | Schedules `backup-db.ps1` daily in Windows Task Scheduler |
| `pg-tools.ps1` | Shared helpers (finds pg_dump or Docker) |
| `row-counts.sql`, `supabase-stubs.sql` | SQL used by the scripts |
| `tests/` | Windows PowerShell 5.1 test scripts; run each with `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\backup\tests\<name>.ps1` |

Retention: the newest 14 backups, plus the first backup of each month
forever. Each dump is small (a few MB), so this stays tiny.

## One-time setup

1. **Postgres tools.** `backup-db.ps1` needs `pg_dump` 17 or newer;
   `restore-test.ps1` also needs a Postgres it can restore into (Docker or
   a local server via `-LocalUrl` — the CLI tools alone have no server).
   - **PostgreSQL 17 full install (recommended for this PC)** — the EDB
     installer from postgresql.org/download/windows gives `pg_dump` for the
     nightly job plus a local server for `restore-test.ps1 -LocalUrl`, all
     without Docker. ("Command Line Tools" alone is enough for backups but
     can't run the restore test.) The scripts find it in
     `C:\Program Files\PostgreSQL\` even if it isn't on PATH.
   - **Docker Desktop** — the scripts use the `postgres:17` image for both
     jobs. The nightly task only works if Docker Desktop is actually
     running at backup time, so the full PostgreSQL install is the safer
     default here.

   It must be version 17 or newer: Supabase runs Postgres 17, and an older
   `pg_dump` refuses to dump it.

2. **Connection string.** Copy `scripts/backup/backup.env.example` to
   `.env.backup.local` in the repo root and paste in the **Session pooler**
   string from the Supabase dashboard (Connect button, top bar) with your
   database password. Only the URL form
   (`postgresql://user:password@host:5432/postgres`) is accepted — a
   keyword/value string (`host=… password=…`) is refused, and special
   characters in the password must be percent-encoded (`@` → `%40`).
   A literal `@` is refused anywhere after the host too, so a query
   option that legitimately contains one (e.g. an email address in
   `application_name`) is not supported unless it is percent-encoded as
   `%40` — the pooler string needs no query options anyway.
   `.env*` files are already gitignored — keep it that
   way, this repo is public.

3. **First backup and restore test**, from the repo root in PowerShell:

   ```powershell
   .\scripts\backup\backup-db.ps1
   .\scripts\backup\restore-test.ps1 -LocalUrl "postgresql://postgres@localhost:5432"
   ```

   `-LocalUrl` restores into the local server you installed (this PC has
   no Docker); the password comes from `%APPDATA%\postgresql\pgpass.conf`,
   which was set up during the PostgreSQL install. On a machine with
   Docker Desktop instead, `.\scripts\backup\restore-test.ps1` with no
   arguments runs the test in a throwaway container.

   The restore test should end with `PASS  All 21 tables match (<N> rows).`

   If Windows blocks the scripts ("running scripts is disabled"), run once:
   `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then
   `Get-ChildItem .\scripts\backup\*.ps1 | Unblock-File`.

4. **Schedule it:**

   ```powershell
   .\scripts\backup\install-backup-task.ps1
   ```

   Runs daily at 8:15 PM, but only while you're signed in and online; if
   the PC was off or asleep at 8:15 PM it runs as soon as you're back.
   Change the time with `-At '7:00 AM'`.

## Keeping a copy off this PC

A backup that only lives on one hard drive dies with that drive. On this
PC Documents is already redirected to OneDrive, so the default
`Documents\crying-gents-backups` folder already syncs off the PC and no
`-BackupDir` is needed. If yours isn't, point the backups at your OneDrive
folder so they sync automatically:

```powershell
.\scripts\backup\install-backup-task.ps1 -BackupDir "$env:OneDrive\crying-gents-backups"
```

(Pass the same `-BackupDir` to `restore-test.ps1` when you test.)

## Routine

- **Check** `backup.log` in the backup folder now and then — every run
  ends with an `OK` or `FAILED` line.
- **Restore test** once a month and before any risky change (big
  migration, letting an agent loose on the schema).
- **Before 2027**, when the site replaces ESPN and Supabase becomes the
  only copy of new data, consider Supabase Pro ($25/mo, daily backups).
  Keep these scripts running either way.

## Restoring for real

If Supabase data is ever lost or damaged:

0. Disable the "ESPN sync" workflow first (Actions → ESPN sync → Disable)
   so a scheduled sync can't write mid-restore, and check the Actions tab
   that no sync run is in progress — cancel it if one is. Re-enable it at
   the end.
1. Run `restore-test.ps1 -DumpFile <the good dump> -LocalUrl "postgresql://postgres@localhost:5432"`
   first to confirm it's the one you want.
2. Take a fresh backup of the current state, even if it's broken, in
   case you need something from it. Then copy that dump OUT of the backup
   folder (or rename it so it no longer matches `league_*.dump`): as the
   newest dump it would become the default restore target and a normal
   retention candidate, neither of which you want mid-recovery. Disable
   the scheduled task while you work (`Disable-ScheduledTask -TaskName
   'Crying Gents DB Backup'`; re-enable with `Enable-ScheduledTask` after),
   and always pass `-DumpFile` explicitly so no step silently picks the
   "latest" dump.
3. If tables are missing or the schema is damaged: `pnpm db:migrate`
   (`supabase db push`) only applies migrations missing from the migration
   history — it will NOT re-create a dropped table whose migration is
   already recorded. So if tables are missing, stop and ask for help;
   there is no automated path for that case in this plan.
4. Generate the truncate list in the Supabase SQL editor — it has to cover
   every table and drifts when a migration adds one (21 tables today):

   ```sql
   select string_agg(format('%I', table_name), ', ' order by table_name)
   from information_schema.tables
   where table_schema = 'public' and table_type = 'BASE TABLE';
   ```

   Then from PowerShell, turn the dump into a data-only SQL file, and empty
   the tables and load the data in ONE transaction: if anything fails the
   whole thing rolls back and nothing is left emptied.
   `session_replication_role = replica` skips foreign-key checks during the
   load, since the dump's table order isn't parent-first; this is the same
   method Supabase's own restore guide uses.

   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --data-only --no-owner --no-privileges -f "$env:TEMP\data.sql" <the good dump>
   $env:PGPASSWORD = Read-Host "Supabase database password"   # not saved anywhere
   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" --dbname "<session pooler URL WITHOUT the :password part>" --single-transaction -v ON_ERROR_STOP=1 `
     -c "SET session_replication_role = replica" -c "truncate <list from the query above> cascade" -f "$env:TEMP\data.sql"
   Remove-Item Env:PGPASSWORD; Remove-Item "$env:TEMP\data.sql"
   ```

   Adjust `17` if you installed a newer major version. `data.sql` goes to
   TEMP, not the repo: it holds the whole league dataset and this repo is
   public. If Supabase refuses `SET session_replication_role` (it needs an
   elevated role), nothing has been changed because it is one transaction:
   stop and ask for help.

   The season-lock triggers (migration `20261210000001_season_lock.sql`)
   do not block this path: TRUNCATE does not fire the row triggers, and
   `session_replication_role = replica` disables them during the load, so
   a restore deliberately bypasses the season lock. That is intended for
   a disaster restore only — the owner runs it, and the restored rows
   must come from a backup, never hand-edited. After the load the
   triggers are active again.

   Check afterwards: `select year, is_locked from seasons order by year;`
   matches what it was before the incident.

5. Re-enable the "ESPN sync" workflow and re-run it so the site rebuilds.

## Querying the data locally

With the local PostgreSQL install (this PC — no Docker):

```powershell
.\scripts\backup\restore-test.ps1 -LocalUrl "postgresql://postgres@localhost:5432"
```

The `league_restore` database stays on the local server afterwards
(`-Keep` changes nothing in this mode — it only controls the Docker
container). Connect any SQL tool (DBeaver, pgAdmin, VS Code) to
`postgresql://postgres@localhost:5432/league_restore`; the password comes
from `%APPDATA%\postgresql\pgpass.conf`. Drop it when done:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" "postgresql://postgres@localhost:5432/postgres" -c "drop database league_restore"
```

With Docker Desktop instead:

```powershell
.\scripts\backup\restore-test.ps1 -Keep
```

Then connect to `postgresql://postgres:restoretest@localhost:55432/league_restore`.
Remove it with `docker rm -f cryinggents-restore-test`.

## What's not in the backup

Only the `public` schema. That's all of the league data. Supabase's
internal schemas (auth, storage) are left out: the site doesn't use
logins or file storage yet. Revisit this once sign-in (ROADMAP Phase 4) ships.
