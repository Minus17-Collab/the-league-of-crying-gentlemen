# B1 fix round 5 (docs only, after moving onto main a8f6c56)

The worktree moved to `C:\Users\MinusPC\CascadeProjects\Fantasy Football Website\.worktrees\backup-db`
(branch `backup/local-db-backups`, now based on main a8f6c56). Edit only `scripts/backup/README.md` there.
No commits. Do not delete any file. Never read pgpass.conf or any .env file.

Main now has migration `20261210000001_season_lock.sql`: BEFORE INSERT/UPDATE/DELETE row triggers block writes to
locked seasons' rows in matchups, lineup_entries, draft_picks, transactions, teams, scoring_rules, roster_slots,
stat_lines, and block deleting/changing a locked `seasons` row.

- **W1** In "Restoring for real", step 4, add a short note after the psql command: TRUNCATE does not fire these row
  triggers and `session_replication_role = replica` disables them during the load, so this path deliberately
  bypasses the season lock. That is intended for a disaster restore only, the owner runs it, and the restored rows
  must come from a backup (never hand-edited). After the load the triggers are active again.
- **W2** Same section: add "Check afterwards: `select year, is_locked from seasons order by year;` matches what it
  was before the incident."

Done when: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\backup\tests\parse.ps1` and
`secrets.ps1` still pass, claims released, UPDATE to Claude.
