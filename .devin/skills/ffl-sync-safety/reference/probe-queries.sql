-- Read-only integrity probes. Run them before and after any sync change and compare.
-- Every "bad_*" value should be 0. Every other value should not drop unexpectedly.

-- Sync health
select status, scope, week, left(message, 160) msg, finished_at
from sync_runs order by id desc limit 10;

-- Seasons and lock state
select year, is_locked, regular_weeks, playoff_teams, playoff_matchup_period_length from seasons order by year;

-- Championship week must equal regular_weeks + ceil(log2(playoff_teams)) * period_length
select s.year, array_agg(distinct m.week) champ_weeks, count(*) n,
       s.regular_weeks + ceil(log(2, s.playoff_teams)) * coalesce(s.playoff_matchup_period_length, 1) expected
from matchups m join seasons s on s.id = m.season_id
where m.is_championship group by s.year, s.regular_weeks, s.playoff_teams, s.playoff_matchup_period_length order by 1;

-- bad_matchup_count: weeks whose matchup count != teams/2 (regular season)
select s.year, m.week, count(*) n
from matchups m join seasons s on s.id = m.season_id
where not m.is_playoff
group by s.year, m.week, s.id
having count(*) <> (select count(*) from teams t where t.season_id = s.id) / 2;

-- bad_null_points: starters in final weeks with no points
select s.year, le.week, count(*) bad_null_points
from lineup_entries le join teams t on t.id = le.team_id join seasons s on s.id = t.season_id
where le.is_starter and le.points is null
  and exists (select 1 from matchups m where m.season_id = s.id and m.week = le.week and m.is_final)
group by 1, 2 order by 1, 2;

-- Transactions per season/week (history must not shrink)
select s.year, count(*) n, count(distinct t.week) weeks
from transactions t join seasons s on s.id = t.season_id group by 1 order by 1;

-- Stat lines per week for the open season
select week, count(*) from stat_lines where year = (select max(year) from seasons where not is_locked) group by 1 order by 1;

-- bad_dup_matchups
select count(*) bad_dup_matchups from (
  select season_id, week, least(home_team_id, away_team_id), greatest(home_team_id, away_team_id)
  from matchups group by 1, 2, 3, 4 having count(*) > 1) d;

-- bad_provider_ids_in_players: numeric ESPN proTeamId stored as nfl_team
select count(*) bad_provider_ids_in_players from players where nfl_team ~ '^[0-9]+$';

-- bad_starter_sum: the most important scoring check. The starter points sum must equal the matchup score (0.01 tolerance).
-- 2026-12-08: 0 rows for 2023-2025; 120 rows for 2026 (all lineup points NULL, audit F-03).
select s.year, count(*) bad_starter_sum from (
  select s.id sid, sum(le.points) filter (where le.is_starter) starter_sum,
         case when m.home_team_id = t.id then m.home_score else m.away_score end ms
  from lineup_entries le join teams t on t.id = le.team_id join seasons s on s.id = t.season_id
  join matchups m on m.season_id = s.id and m.week = le.week and t.id in (m.home_team_id, m.away_team_id)
  where m.is_final group by s.id, le.week, t.id, m.home_team_id, m.home_score, m.away_score) x
join seasons s on s.id = x.sid where abs(coalesce(starter_sum, 0) - ms) > 0.01 group by 1 order by 1;
