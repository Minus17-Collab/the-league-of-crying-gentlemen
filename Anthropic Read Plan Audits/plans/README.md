# Execution plans: full-audit-2026-12

The report is `../2026-12-full-audit.md`. Each plan is self-contained so a fresh Devin (SWE-2 High) session can run it without the whole report.

| Plan | Findings | Blocked on | Deadline |
|---|---|---|---|
| P1 sync season + playoffs | F-01, F-07, F-09, F-12, F-13 | owner approval | before week 15 (Dec 17) |
| P2 sync data integrity | F-02, F-04, F-06, F-10 | Q2, a Supabase branch | before semifinals (Dec 24) |
| P3 lineup points | F-03 | Q1 | before the season locks |
| P4 lock + constraints | F-08, F-14, F-15, F-16 | Q4, Q5 | before the season locks (~Jan 5) |
| P5 scripts → TS (P5a–e) | F-05, F-11, F-20 | Q6 | after P1–P3 |
| P6 types / P7 tests / P8 design / P9 docs | I-02 (first, live pages wrong today), F-19, I-08, F-21, D-01..D-11, F-17, F-18 | owner approval | none |
| P10 dependencies | I-07 (next, sharp, Dependabot) | owner approval | none |

## How to run one with Devin

1. The owner approves the plan.
2. Claude unlocks that plan's scope (`coord.py unlock`, or a partial release) and sends Devin a REQUEST: "Execute plans/Pn-….md".
3. Wake Devin on the free model:
   ```
   .agents/wake_devin.ps1 -Model swe-2-high -Prompt "Check your inbox and execute the plan it names. Follow the plan's STOP conditions exactly. Do not commit."
   ```
4. Devin replies with an UPDATE. Claude checks the diff, and a Claude subagent validates any test changes. Then the owner reviews and commits.
