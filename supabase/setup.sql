-- Delaware Sports database setup. Paste all of this into Supabase > SQL Editor.
-- 1. Change the admin password below (8 characters or more).  2. Press Run.
-- Safe to run again, for example to change the password. It never erases scores.

set ds.admin = 'CHANGE-ME';

-- Nothing below needs editing ------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- The app was first called LCTT. Keep everything saved then, under the new names.
do $$
declare t text;
begin
  if to_regclass('public.lctt_docs') is not null and to_regclass('public.ds_docs') is null then
    foreach t in array array['docs', 'scorers', 'sessions', 'codes', 'passes', 'tries'] loop
      if to_regclass('public.lctt_' || t) is not null then execute format('alter table public.%I rename to %I', 'lctt_' || t, 'ds_' || t); end if;
    end loop;
    if to_regclass('public.lctt_rev') is not null then alter sequence public.lctt_rev rename to ds_rev; end if;
  end if;
end $$;
drop function if exists public.lctt_login(text, text);
drop function if exists public.lctt_write(text, text, jsonb);
drop function if exists public.lctt_who(text);
drop function if exists public.lctt_code(text, text);
drop function if exists public.lctt_codes(text, text, text, text);
drop function if exists public.lctt_links(text, text, text);
drop function if exists public.lctt_is_admin(text);
drop table if exists public.lctt_keys;

-- Everything the app shows: teams, lineups and scores. Anyone may read it.
create table if not exists public.ds_docs (
  path text primary key,
  data jsonb,                       -- null means cleared
  rev  bigint not null default 0    -- grows with every save, so newer always wins
);
create sequence if not exists public.ds_rev;
-- Private tables: no policies and no grants, so only the functions below reach them.
create table if not exists public.ds_scorers (
  name text primary key, hash text not null, fails int not null default 0, wait_until timestamptz
);
create table if not exists public.ds_sessions (
  token_hash text primary key, name text not null references public.ds_scorers on delete cascade, expires timestamptz not null
);
-- One 4-digit captain code per tournament, kept in a row for each team, and the sign-ins made with it.
create table if not exists public.ds_codes (
  cup text not null, team text not null check (team in ('a', 'b')), code text not null check (code ~ '^[0-9]{4}$'), primary key (cup, team)
);
create table if not exists public.ds_passes (
  token_hash text primary key, cup text not null, team text not null, foreign key (cup, team) references public.ds_codes on delete cascade
);
create table if not exists public.ds_tries (cup text primary key, fails int not null default 0, wait_until timestamptz);
alter table public.ds_codes enable row level security;
alter table public.ds_passes enable row level security;
alter table public.ds_tries enable row level security;
revoke all on public.ds_codes, public.ds_passes, public.ds_tries from public, anon, authenticated;
alter table public.ds_docs enable row level security;
alter table public.ds_scorers enable row level security;
alter table public.ds_sessions enable row level security;
revoke all on public.ds_docs, public.ds_scorers, public.ds_sessions from public, anon, authenticated;
revoke all on sequence public.ds_rev from public, anon, authenticated;
grant select on public.ds_docs to anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'ds_docs' and policyname = 'anyone can watch') then
    create policy "anyone can watch" on public.ds_docs for select to anon, authenticated using (true);
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'ds_docs') then
    alter publication supabase_realtime add table public.ds_docs;
  end if;
end $$;

-- Swap a password for a 14-day sign-in. Eight wrong tries pause that login for a minute.
create or replace function public.ds_login(p_name text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s ds_scorers; t text;
begin
  select * into s from ds_scorers where name = p_name for update;
  if not found then return '{"error":"wrong"}'; end if;
  if s.wait_until > now() then return '{"error":"wait"}'; end if;
  if s.hash <> crypt(left(coalesce(p_password, ''), 72), s.hash) then
    update ds_scorers set fails = case when fails >= 7 then 0 else fails + 1 end,
      wait_until = case when fails >= 7 then now() + interval '1 minute' end where name = s.name;
    return '{"error":"wrong"}';
  end if;
  update ds_scorers set fails = 0, wait_until = null where name = s.name;
  delete from ds_sessions where expires < now();
  t := encode(gen_random_bytes(24), 'hex');
  insert into ds_sessions values (encode(digest(t, 'sha256'), 'hex'), s.name, now() + interval '14 days');
  return jsonb_build_object('token', t);
end $$;

-- True while p_token is the admin's sign-in.
create or replace function public.ds_is_admin(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select exists (select 1 from ds_sessions where name = 'admin' and expires > now()
    and token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex'));
$$;

-- Which team a captain's sign-in belongs to, or null.
create or replace function public.ds_who(p_key text) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('cup', k.cup, 'team', k.team) from ds_passes k
    join ds_docs d on d.path = 'cups/' || k.cup and coalesce(d.data->>'gone', '') <> 'true'
    where k.token_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex');
$$;

-- An earlier version had a code per team: both teams now use team a's.
update public.ds_codes b set code = a.code from public.ds_codes a where a.cup = b.cup and a.team = 'a' and b.team = 'b' and b.code <> a.code;

-- Swap the captain code for a sign-in to one team. Four digits can be guessed, so every fifth wrong
-- try for a tournament pauses new sign-ins: 5 minutes, then 15, then an hour each time. Captains who
-- are already signed in are not affected, and a new code from the admin ends the pause.
create or replace function public.ds_code(p_cup text, p_code text, p_team text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare y ds_tries; t text; n int;
begin
  if p_team is null or p_team not in ('a', 'b') or not exists (select 1 from ds_docs where path = 'cups/' || p_cup and coalesce(data->>'gone', '') <> 'true') then return '{"error":"wrong"}'; end if;
  insert into ds_tries (cup) values (p_cup) on conflict do nothing;
  select * into y from ds_tries where cup = p_cup for update;
  if y.wait_until > now() then return '{"error":"wait"}'; end if;
  if not exists (select 1 from ds_codes where cup = p_cup and team = p_team and code = p_code) then
    n := y.fails + 1;
    update ds_tries set fails = n, wait_until = case when n % 5 = 0 then now() + case n when 5 then interval '5 minutes' when 10 then interval '15 minutes' else interval '1 hour' end end where cup = p_cup;
    return '{"error":"wrong"}';
  end if;
  update ds_tries set fails = 0, wait_until = null where cup = p_cup;
  t := encode(gen_random_bytes(24), 'hex');
  insert into ds_passes values (encode(digest(t, 'sha256'), 'hex'), p_cup, p_team);
  return jsonb_build_object('token', t);
end $$;

-- The admin sees or changes a tournament's captain code. Changing it signs its captains out.
create or replace function public.ds_codes(p_token text, p_cup text, p_code text default null) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c text := p_code;
begin
  if not ds_is_admin(p_token) then raise exception 'signed_out' using errcode = '28000'; end if;
  if p_cup is null or p_cup !~ '^[a-z0-9]{1,20}$' or p_code !~ '^[0-9]{4}$' then raise exception 'bad_data' using errcode = '22023'; end if;
  if c is null then
    select code into c from ds_codes where cup = p_cup and team = 'a';
    if c is not null then return c; end if;
    c := (1000 + ('x' || encode(gen_random_bytes(3), 'hex'))::bit(24)::int % 9000)::text;
  end if;
  delete from ds_codes where cup = p_cup;
  delete from ds_tries where cup = p_cup;
  insert into ds_codes values (p_cup, 'a', c), (p_cup, 'b', c);
  return c;
end $$;

-- The only way to change anything. The admin can change everything. A captain or vice captain
-- can change the scores and lineups of their tournament, and the players of their own team.
-- In singles and doubles events the scorers use the same sign-in, as team a, whose list holds everyone.
create or replace function public.ds_write(p_token text, p_path text, p_data jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r bigint; boss boolean := ds_is_admin(p_token); k jsonb; old jsonb; c text; t text;
begin
  if not boss then k := ds_who(p_token); if k is null then raise exception 'signed_out' using errcode = '28000'; end if; end if;
  if p_path is null or p_data is null
     or p_path !~ '^(settings/app|cups/[a-z0-9]{1,20}|c/[a-z0-9]{1,20}/(teams/[ab]|matches/[a-z0-9]{1,12}))$'
     or jsonb_typeof(p_data) <> 'object' or length(p_data::text) > 4000 then
    raise exception 'bad_data' using errcode = '22023';
  end if;
  c := split_part(p_path, '/', 2); t := split_part(p_path, '/', 4);
  if not boss and (p_path !~ '^c/' or c <> k->>'cup' or (p_path ~ '/teams/' and t <> k->>'team')) then
    raise exception 'admin_only' using errcode = '22023';
  end if;
  if p_path ~ '/teams/' then
    select data into old from ds_docs where path = p_path;
    if not boss then                  -- who is captain stays the admin's choice
      p_data := (p_data - 'cap' - 'vice') || jsonb_build_object('cap', coalesce(old->'cap', '0'), 'vice', coalesce(old->'vice', '1'));
    end if;
  end if;
  insert into ds_docs as d values (p_path, p_data, nextval('ds_rev'))
    on conflict (path) do update set data = excluded.data, rev = nextval('ds_rev') returning d.rev into r;
  return r;
end $$;
revoke all on function public.ds_login(text, text), public.ds_write(text, text, jsonb), public.ds_who(text), public.ds_code(text, text, text), public.ds_codes(text, text, text), public.ds_is_admin(text) from public, anon, authenticated;
grant execute on function public.ds_login(text, text), public.ds_write(text, text, jsonb), public.ds_who(text), public.ds_code(text, text, text), public.ds_codes(text, text, text) to anon, authenticated;

-- Save the admin password, scrambled so nobody can read it back.
do $$
declare pw text := current_setting('ds.admin');
begin
  if pw = 'CHANGE-ME' or length(pw) < 8 then
    raise exception 'Set an admin password of 8 or more characters at the top, then press Run again.';
  end if;
  delete from public.ds_scorers where name <> 'admin';     -- logins from an earlier version
  delete from public.ds_sessions;
  insert into public.ds_scorers (name, hash) values ('admin', extensions.crypt(pw, extensions.gen_salt('bf', 10)))
    on conflict (name) do update set hash = excluded.hash, fails = 0, wait_until = null;
end $$;
select 'Delaware Sports is ready. Sign in as admin in the app.' as result;
