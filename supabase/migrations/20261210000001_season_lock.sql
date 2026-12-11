-- ============================================================
-- P4a: SEASON LOCK (plan P4, full-audit-2026-12; owner decisions
-- 2026-12-08: Q4 automatic detection + owner-approved lock, and the
-- permanent 2023 all-time exclusion). Additive only.
-- ============================================================
--
-- 1. seasons gains two columns:
--    - exclude_from_alltime: season 1 (2023) is permanently excluded
--      from all-time record comparisons (materially different scoring
--      rules and team count). Owner decision already encoded as
--      PERMANENTLY_EXCLUDED_SEASON_YEARS = [2023] in
--      src/lib/data/records.ts / scripts/compute-records.mjs /
--      src/lib/data/league.ts — this column replaces that constant.
--    - lock_pending_at: set by scripts/lock-season.ts --check once the
--      season is final and due; while set, the sync treats the season
--      as read-only until the owner confirms the lock.
--
-- 2. enforce_season_unlocked(): row trigger that refuses writes to a
--    locked season's data (AGENTS.md "Seasons are immutable once
--    locked"). Attached to every season-scoped write table EXCEPT
--    awards (added after a season ends), record_results,
--    draft_pick_grades, data_gaps and sync_runs (derived/bookkeeping
--    tables that legitimately change after lock).
--
--    Approved-correction bypass (see RUNBOOK): inside one transaction,
--      select set_config('app.allow_locked_write', 'on', true);
--    then make the fix. The GUC is transaction-scoped, so it cannot
--    leak into other writers.
--
-- 3. enforce_locked_season_immutable(): a locked seasons row cannot be
--    deleted, and on UPDATE the only legal change is the is_locked
--    flip itself (the unlock), which may also clear lock_pending_at
--    in the same step. Whole-row jsonb comparison replaces a
--    hand-listed column set so a column added later is covered
--    automatically.

alter table seasons
  add column exclude_from_alltime boolean not null default false,
  add column lock_pending_at timestamptz;

-- Owner decision 2026-12-08: 2023 (season 1, 8 teams, materially
-- different scoring) never counts toward all-time records.
update seasons set exclude_from_alltime = true where year = 2023;

-- Season resolution differs per table, so the trigger function takes
-- a mode argument (TG_ARGV[0]):
--   'season_id' — the row's own season_id column
--     (matchups, draft_picks, transactions, teams, scoring_rules,
--      roster_slots)
--   'via_teams' — resolve through teams.season_id (lineup_entries)
--   'via_year'  — resolve through seasons.year (stat_lines has no
--                 season_id, only a year)
create or replace function public.enforce_season_unlocked()
returns trigger
language plpgsql
security invoker
as $$
declare
  mode text := TG_ARGV[0];
  old_season_id uuid;
  new_season_id uuid;
  locked_year int;
begin
  if current_setting('app.allow_locked_write', true) = 'on' then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;

  if mode = 'season_id' then
    if TG_OP <> 'INSERT' then old_season_id := OLD.season_id; end if;
    if TG_OP <> 'DELETE' then new_season_id := NEW.season_id; end if;
  elsif mode = 'via_teams' then
    if TG_OP <> 'INSERT' then
      select season_id into old_season_id
        from public.teams where id = OLD.team_id;
    end if;
    if TG_OP <> 'DELETE' then
      select season_id into new_season_id
        from public.teams where id = NEW.team_id;
    end if;
  elsif mode = 'via_year' then
    if TG_OP <> 'INSERT' then
      select id into old_season_id
        from public.seasons where year = OLD.year;
    end if;
    if TG_OP <> 'DELETE' then
      select id into new_season_id
        from public.seasons where year = NEW.year;
    end if;
  else
    raise exception 'enforce_season_unlocked: unknown mode %', mode;
  end if;

  -- On UPDATE both the old and the new season must be unlocked: a
  -- write may neither leave nor enter a locked season.
  perform 1 from public.seasons where id = old_season_id and is_locked;
  if found then
    select year into locked_year from public.seasons where id = old_season_id;
    raise exception 'season % is locked', locked_year;
  end if;
  if new_season_id is distinct from old_season_id then
    perform 1 from public.seasons where id = new_season_id and is_locked;
    if found then
      select year into locked_year from public.seasons where id = new_season_id;
      raise exception 'season % is locked', locked_year;
    end if;
  end if;

  -- A BEFORE trigger returning NULL would silently cancel the write.
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

create trigger matchups_enforce_season_unlocked
  before insert or update or delete on public.matchups
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger lineup_entries_enforce_season_unlocked
  before insert or update or delete on public.lineup_entries
  for each row execute function public.enforce_season_unlocked('via_teams');

create trigger draft_picks_enforce_season_unlocked
  before insert or update or delete on public.draft_picks
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger transactions_enforce_season_unlocked
  before insert or update or delete on public.transactions
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger teams_enforce_season_unlocked
  before insert or update or delete on public.teams
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger scoring_rules_enforce_season_unlocked
  before insert or update or delete on public.scoring_rules
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger roster_slots_enforce_season_unlocked
  before insert or update or delete on public.roster_slots
  for each row execute function public.enforce_season_unlocked('season_id');

create trigger stat_lines_enforce_season_unlocked
  before insert or update or delete on public.stat_lines
  for each row execute function public.enforce_season_unlocked('via_year');

-- A locked seasons row cannot be deleted; on UPDATE the only legal
-- change is is_locked itself (the unlock), which may also clear
-- lock_pending_at in the same step. Whole-row jsonb comparison covers
-- every column, including any added later.
create or replace function public.enforce_locked_season_immutable()
returns trigger
language plpgsql
security invoker
as $$
begin
  if current_setting('app.allow_locked_write', true) = 'on' then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;

  if TG_OP = 'DELETE' then
    if OLD.is_locked then
      raise exception 'season % is locked', OLD.year;
    end if;
    return OLD;
  end if;

  if not OLD.is_locked then
    return NEW;
  end if;

  -- The unlock: is_locked flips to false and lock_pending_at may be
  -- cleared in the same step; every other column must compare equal.
  if NEW.is_locked = false then
    if to_jsonb(NEW) - 'is_locked' - 'lock_pending_at'
       = to_jsonb(OLD) - 'is_locked' - 'lock_pending_at' then
      return NEW;
    end if;
    raise exception 'season % is locked', OLD.year;
  end if;

  -- Still locked: every column other than is_locked must compare
  -- equal (is_locked itself stays true on both sides here).
  if to_jsonb(NEW) - 'is_locked' = to_jsonb(OLD) - 'is_locked' then
    return NEW;
  end if;
  raise exception 'season % is locked', OLD.year;
end;
$$;

create trigger seasons_enforce_locked_immutable
  before update or delete on public.seasons
  for each row execute function public.enforce_locked_season_immutable();
