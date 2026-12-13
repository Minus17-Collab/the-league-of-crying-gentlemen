-- Minimal stand-ins for the Supabase pieces the league schema references,
-- so a dump of the `public` schema restores into plain Postgres.
-- Used only by restore-test.ps1; never run this against Supabase itself.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

create schema if not exists auth;
create schema if not exists extensions;

-- franchises.owner_user_id has a foreign key to auth.users(id).
create table if not exists auth.users (id uuid primary key);

-- RLS policies call these; locally everything runs as the superuser anyway.
create or replace function auth.uid() returns uuid
  language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text
  language sql stable as $$ select 'service_role'::text $$;
