# Finding template (AGENTS.md audit format + evidence)

```
### F-NN: <one-line defect statement> — <SEVERITY>[, deadline <date>]
- Files: path/to/file:line[, ...]
- Behavior: <what goes wrong, for whom, when>
- Evidence: <probe query result / grep / screenshot measurement, with date>
- Fix: <smallest change that removes the cause; mention migrations as additive>
- Depends on: F-XX (<why: same behavior>) | none
- Status: open | fixed | verified
```

## Good vs weak

Weak: "The transaction sync may have issues with history."

Good: "F-02: The transaction sync deletes the whole season's history and re-inserts only the current period — CRITICAL. Evidence: 2026 has 9 transactions, all week 13 (probe, 2026-12-08). Fix: fetch per `scoringPeriodId` and upsert on `(season_id, external_id)`."

## Fix-order block

```
## Fix order
### Phase 1: F-01, F-04
### Phase 2: F-03 (depends on F-01)
--- UNLOCK POINT: F-01, F-03, F-04 have no pending dependents ---
```
