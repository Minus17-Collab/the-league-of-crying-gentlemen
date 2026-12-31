-- ============================================================
-- P2: NATURAL KEYS + ATOMIC WEEK REPLACEMENT (additive only)
-- ============================================================
-- Stops sync data loss: transactions get a provider id for upserts,
-- matchups get a natural-key guard index, and week-scoped
-- delete-then-insert moves into security-invoker functions that run
-- inside one transaction and refuse locked seasons.
--
-- NOTE: not applied anywhere by this commit. Pre-check before applying:
-- the bad_dup_matchups probe in
-- .claude/skills/ffl-sync-safety/reference/probe-queries.sql must return
-- 0 across all seasons (it was 0 on 2026-12-08), or
-- matchups_natural_uidx fails to build. Run `pnpm db:types` afterwards.

-- ESPN transaction ids let the sync upsert instead of season-wide
-- delete-then-insert (audit F-02).
alter table transactions
  add column external_id text;

-- A plain UNIQUE constraint, not a partial index: supabase-js
-- ON CONFLICT needs a real constraint target (Postgres 42P10 on partial
-- indexes). NULLs never collide, so any row without an external_id is
-- unaffected.
-- Rows written by the old sync carry the ESPN id in details.transactionId.
-- Fill external_id from it, so the first upsert updates those rows
-- instead of duplicating them.
update transactions
  set external_id = details->>'transactionId'
  where external_id is null and details ? 'transactionId';

alter table transactions
  add constraint transactions_season_external_key
  unique (season_id, external_id);

-- Guard only — never an ON CONFLICT target. Blocks the same
-- (season, week, team-pair) matchup being stored twice regardless of
-- home/away orientation.
create unique index matchups_natural_uidx
  on matchups (
    season_id,
    week,
    least(home_team_id, away_team_id),
    greatest(home_team_id, away_team_id)
  );

-- Atomically replace one week's matchups and/or lineups for a season.
-- Each jsonb argument is independent: NULL skips that table entirely,
-- an array (even '[]') deletes the week and re-inserts — the shrink
-- guard in scripts/sync-espn.mjs runs before this is called. Everything
-- inside the function is one Postgres transaction.
create or replace function sync_replace_week(
  p_season uuid,
  p_week int,
  p_matchups jsonb default null,
  p_lineups jsonb default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_locked boolean;
begin
  select is_locked into v_locked from seasons where id = p_season;
  if v_locked is null then
    raise exception 'sync_replace_week: season % not found', p_season;
  end if;
  if v_locked then
    raise exception 'sync_replace_week: season % is locked', p_season;
  end if;

  if p_matchups is not null then
    delete from matchups
      where season_id = p_season and week = p_week;
    insert into matchups (
      season_id, week, home_team_id, away_team_id,
      home_score, away_score, is_playoff, is_championship, is_final,
      playoff_bracket
    )
    select
      p_season,
      p_week,
      (r ->> 'home_team_id')::uuid,
      (r ->> 'away_team_id')::uuid,
      (r ->> 'home_score')::numeric,
      (r ->> 'away_score')::numeric,
      coalesce((r ->> 'is_playoff')::boolean, false),
      coalesce((r ->> 'is_championship')::boolean, false),
      coalesce((r ->> 'is_final')::boolean, false),
      r ->> 'playoff_bracket'
    from jsonb_array_elements(p_matchups) r;
  end if;

  if p_lineups is not null then
    delete from lineup_entries
      where week = p_week
        and team_id in (select id from teams where season_id = p_season);
    insert into lineup_entries (team_id, week, player_id, slot_code, is_starter, points)
    select
      (r ->> 'team_id')::uuid,
      p_week,
      (r ->> 'player_id')::uuid,
      r ->> 'slot_code',
      coalesce((r ->> 'is_starter')::boolean, false),
      (r ->> 'points')::numeric
    from jsonb_array_elements(p_lineups) r;
  end if;
end;
$$;

-- Atomically replace one (year, week, source='espn') stat_lines set so
-- stale stat keys disappear (audit F-04). stat_lines carries `year`
-- instead of season_id, so the lock check joins seasons on year.
create or replace function sync_replace_stat_lines(
  p_year int,
  p_week int,
  p_rows jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_locked boolean;
begin
  select bool_or(is_locked) into v_locked from seasons where year = p_year;
  if v_locked is null then
    raise exception 'sync_replace_stat_lines: no season for year %', p_year;
  end if;
  if v_locked then
    raise exception 'sync_replace_stat_lines: season year % is locked', p_year;
  end if;

  delete from stat_lines
    where year = p_year and week = p_week and source = 'espn';
  insert into stat_lines (player_id, year, week, stat_key, value, source)
  select
    (r ->> 'player_id')::uuid,
    p_year,
    p_week,
    r ->> 'stat_key',
    (r ->> 'value')::numeric,
    'espn'
  from jsonb_array_elements(p_rows) r;
end;
$$;

-- The anon key is public in the site bundle: only the service role may
-- run the write functions. RLS is untouched (security invoker) —
-- service_role bypasses it anyway.
revoke execute on function sync_replace_week(uuid, int, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function sync_replace_week(uuid, int, jsonb, jsonb)
  to service_role;

revoke execute on function sync_replace_stat_lines(int, int, jsonb)
  from public, anon, authenticated;
grant execute on function sync_replace_stat_lines(int, int, jsonb)
  to service_role;
