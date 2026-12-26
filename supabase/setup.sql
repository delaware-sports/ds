-- LCTT database setup. Paste all of this into Supabase > SQL Editor.
-- 1. Change the admin password below (8 characters or more).  2. Press Run.
-- Safe to run again, for example to change the password. It never erases scores.

set lctt.admin = 'CHANGE-ME';

-- Nothing below needs editing ------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Everything the app shows: teams, lineups and scores. Anyone may read it.
create table if not exists public.lctt_docs (
  path text primary key,
  data jsonb,                       -- null means cleared
  rev  bigint not null default 0    -- grows with every save, so newer always wins
);
create sequence if not exists public.lctt_rev;
-- Private tables: no policies and no grants, so only the functions below reach them.
create table if not exists public.lctt_scorers (
  name text primary key, hash text not null, fails int not null default 0, wait_until timestamptz
);
create table if not exists public.lctt_sessions (
  token_hash text primary key, name text not null references public.lctt_scorers on delete cascade, expires timestamptz not null
);
-- Private links for each tournament's captains (a1, b1) and vice captains (a2, b2).
create table if not exists public.lctt_keys (
  cup text not null, role text not null check (role in ('a1', 'a2', 'b1', 'b2')), key text not null unique, primary key (cup, role)
);
alter table public.lctt_keys enable row level security;
revoke all on public.lctt_keys from public, anon, authenticated;
alter table public.lctt_docs enable row level security;
alter table public.lctt_scorers enable row level security;
alter table public.lctt_sessions enable row level security;
revoke all on public.lctt_docs, public.lctt_scorers, public.lctt_sessions from public, anon, authenticated;
revoke all on sequence public.lctt_rev from public, anon, authenticated;
grant select on public.lctt_docs to anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'lctt_docs' and policyname = 'anyone can watch') then
    create policy "anyone can watch" on public.lctt_docs for select to anon, authenticated using (true);
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'lctt_docs') then
    alter publication supabase_realtime add table public.lctt_docs;
  end if;
end $$;

-- Swap a password for a 14-day sign-in. Eight wrong tries pause that login for a minute.
create or replace function public.lctt_login(p_name text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s lctt_scorers; t text;
begin
  select * into s from lctt_scorers where name = p_name for update;
  if not found then return '{"error":"wrong"}'; end if;
  if s.wait_until > now() then return '{"error":"wait"}'; end if;
  if s.hash <> crypt(left(coalesce(p_password, ''), 72), s.hash) then
    update lctt_scorers set fails = case when fails >= 7 then 0 else fails + 1 end,
      wait_until = case when fails >= 7 then now() + interval '1 minute' end where name = s.name;
    return '{"error":"wrong"}';
  end if;
  update lctt_scorers set fails = 0, wait_until = null where name = s.name;
  delete from lctt_sessions where expires < now();
  t := encode(gen_random_bytes(24), 'hex');
  insert into lctt_sessions values (encode(digest(t, 'sha256'), 'hex'), s.name, now() + interval '14 days');
  return jsonb_build_object('token', t);
end $$;

-- True while p_token is the admin's sign-in.
create or replace function public.lctt_is_admin(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select exists (select 1 from lctt_sessions where name = 'admin' and expires > now()
    and token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex'));
$$;

-- Which captain a private link belongs to, or null.
create or replace function public.lctt_who(p_key text) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('cup', k.cup, 'role', k.role) from lctt_keys k
    join lctt_docs d on d.path = 'cups/' || k.cup and coalesce(d.data->>'gone', '') <> 'true' where k.key = p_key;
$$;

-- The admin's list of private links for one tournament. p_reset replaces one of them.
create or replace function public.lctt_links(p_token text, p_cup text, p_reset text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not lctt_is_admin(p_token) then raise exception 'signed_out' using errcode = '28000'; end if;
  if not exists (select 1 from lctt_docs where path = 'cups/' || p_cup) then raise exception 'bad_data' using errcode = '22023'; end if;
  delete from lctt_keys where cup = p_cup and role = p_reset;
  insert into lctt_keys select p_cup, r, encode(gen_random_bytes(16), 'hex') from unnest(array['a1', 'a2', 'b1', 'b2']) r on conflict (cup, role) do nothing;
  return (select jsonb_object_agg(role, key) from lctt_keys where cup = p_cup);
end $$;

-- The only way to change anything. The admin can change everything. A captain or vice captain
-- can change the scores and lineups of their tournament, and the players of their own team.
create or replace function public.lctt_write(p_token text, p_path text, p_data jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r bigint; boss boolean := lctt_is_admin(p_token); k jsonb; old jsonb; c text; t text;
begin
  if not boss then k := lctt_who(p_token); if k is null then raise exception 'signed_out' using errcode = '28000'; end if; end if;
  if p_path is null or p_data is null
     or p_path !~ '^(settings/app|cups/[a-z0-9]{1,20}|c/[a-z0-9]{1,20}/(teams/[ab]|matches/(r[1-8][sd][1-6]|tb)))$'
     or jsonb_typeof(p_data) <> 'object' or length(p_data::text) > 4000 then
    raise exception 'bad_data' using errcode = '22023';
  end if;
  c := split_part(p_path, '/', 2); t := split_part(p_path, '/', 4);
  if not boss and (p_path !~ '^c/' or c <> k->>'cup' or (p_path ~ '/teams/' and t <> left(k->>'role', 1))) then
    raise exception 'admin_only' using errcode = '22023';
  end if;
  if p_path ~ '/teams/' then
    select data into old from lctt_docs where path = p_path;
    if not boss then                  -- who is captain stays the admin's choice
      p_data := (p_data - 'cap' - 'vice') || jsonb_build_object('cap', coalesce(old->'cap', '0'), 'vice', coalesce(old->'vice', '1'));
    elsif old is not null then        -- a new captain needs a new link; the old one stops working
      if p_data->'cap' is distinct from old->'cap' then delete from lctt_keys where cup = c and role = t || '1'; end if;
      if p_data->'vice' is distinct from old->'vice' then delete from lctt_keys where cup = c and role = t || '2'; end if;
    end if;
  end if;
  insert into lctt_docs as d values (p_path, p_data, nextval('lctt_rev'))
    on conflict (path) do update set data = excluded.data, rev = nextval('lctt_rev') returning d.rev into r;
  return r;
end $$;
revoke all on function public.lctt_login(text, text), public.lctt_write(text, text, jsonb), public.lctt_who(text), public.lctt_links(text, text, text), public.lctt_is_admin(text) from public, anon, authenticated;
grant execute on function public.lctt_login(text, text), public.lctt_write(text, text, jsonb), public.lctt_who(text), public.lctt_links(text, text, text) to anon, authenticated;

-- Save the admin password, scrambled so nobody can read it back.
do $$
declare pw text := current_setting('lctt.admin');
begin
  if pw = 'CHANGE-ME' or length(pw) < 8 then
    raise exception 'Set an admin password of 8 or more characters at the top, then press Run again.';
  end if;
  delete from public.lctt_scorers where name <> 'admin';     -- logins from an earlier version
  delete from public.lctt_sessions;
  insert into public.lctt_scorers (name, hash) values ('admin', extensions.crypt(pw, extensions.gen_salt('bf', 10)))
    on conflict (name) do update set hash = excluded.hash, fails = 0, wait_until = null;
end $$;
select 'LCTT is ready. Sign in as admin in the app.' as result;
