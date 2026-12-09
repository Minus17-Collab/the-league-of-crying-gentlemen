# Incidents and worked examples

## 2026-12-08 audit (full-audit-2026-12)
Found by reading `scripts/sync-espn.mjs` and running the probes in `probe-queries.sql`:
- **F-02 transactions wiped.** Probe: transactions per season returned `2026: n=9, weeks=1`. Cause: a season-wide delete, then an insert of the current period only. Lesson: a delete scope must equal the fetch scope.
- **F-03 null lineup points.** Probe: `bad_null_points` was every 2026 week. Cause: `mRoster` has no actuals. Lesson: test the write with a probe, not just "no error".
- **F-01 January crash.** Found by reading. Week 17 is played in January. Lesson: never take a season from the clock.
- **F-09 missing failure row.** The Dec 6 failure is absent from `sync_runs`. Lesson: the DB can't record its own outage, so alert out-of-band.

## Earlier (from Devin history)
- a0b56d4: phantom ties from live weeks, fixed in 4 places. Lesson: grep for every consumer of a field before fixing just one.
- 6cca3e6: a sync didn't update the live site. Lesson: a static export needs an explicit rebuild.
- The all-play luck figure wasn't normalized and showed -92 luck for a 12-2 team. Caught only by validating against real data. Lesson: sanity-check outputs against known seasons.

## Example: a good change summary (what reviewers want)
```
Files: scripts/sync-espn.mjs, scripts/lib/sync-helpers.mjs (+test)
Probe before: transactions 2026 n=9 weeks=1
Probe after (branch): transactions 2026 n=214 weeks=13; second run identical
Gate: typecheck/lint/test/build green
Not done / needs owner: apply migration 20261208000001 to prod
```
