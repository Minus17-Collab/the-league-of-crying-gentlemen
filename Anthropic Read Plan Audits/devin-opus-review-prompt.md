You are doing ONE read-only second-opinion review of this repo. Do not edit, create or delete files, and run no commands that change anything. Budget: be efficient, about 40 tool calls at most, then write your answer and stop.

Context:
- Repo: fantasy football league site. Next.js 16 static export, Supabase, ESPN sync in GitHub Actions. Read AGENTS.md first for the invariants and priorities (scoring correctness is #1).
- Claude has written an audit: "Anthropic Read Plan Audits/2026-12-full-audit.md", with execution plans in "Anthropic Read Plan Audits/plans/".

Your task:
1. Independently review the highest-risk code: scripts/sync-espn.mjs, scripts/compute-records.mjs, scripts/compute-draft-grades.mjs, src/lib/scoring/engine.ts, src/lib/records/engine.ts, src/lib/data/league.ts, src/lib/data/records.ts, supabase/migrations/, .github/workflows/.
2. Then read Claude's audit and plans and give your verdict on each finding (F-01 … F-21, D-01 … D-12): AGREE, DISAGREE (with reason and evidence file:line), or AGREE BUT the severity or fix should change.
3. List anything Claude MISSED, especially scoring-correctness, data-loss, locked-season or security issues, each with file:line evidence.
4. Review the plans P1–P5 for steps a SWE-2 executor would get wrong, wrong expected values, or missing STOP conditions.

Output: plain Markdown with these sections: "Verdicts", "Missed findings", "Plan corrections", "Top 5 priorities". Be concrete and cite file:line. No preamble.
