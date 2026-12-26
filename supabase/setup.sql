-- LCTT database setup. Paste all of this into Supabase > SQL Editor.
-- 1. Change the five passwords below (8 characters or more).  2. Press Run.
-- Safe to run again, for example to change passwords. It never erases scores.

set lctt.admin = 'CHANGE-ME';   -- creates, edits and deletes tournaments
set lctt.red1  = 'CHANGE-ME';
set lctt.red2  = 'CHANGE-ME';
set lctt.blue1 = 'CHANGE-ME';
set lctt.blue2 = 'CHANGE-ME';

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

-- The only way to change a score.
create or replace function public.lctt_write(p_token text, p_path text, p_data jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r bigint; who text; live text;
begin
  select name into who from lctt_sessions where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') and expires > now();
  if who is null then
    raise exception 'signed_out' using errcode = '28000';
  end if;
  if p_path is null or p_data is null
     or p_path !~ '^(settings/app|cups/[a-z0-9]{1,20}|c/[a-z0-9]{1,20}/(teams/[ab]|matches/(r[1-8][sd][1-6]|tb)))$'
     or jsonb_typeof(p_data) not in ('object', 'null') or length(p_data::text) > 4000 then
    raise exception 'bad_data' using errcode = '22023';
  end if;
  if who <> 'admin' then              -- scorers: only teams and matches of the live tournament
    select data->>'current' into live from lctt_docs where path = 'settings/app';
    if p_path !~ '^c/' or split_part(p_path, '/', 2) <> coalesce(live, '2027') then
      raise exception 'admin_only' using errcode = '22023';
    end if;
  end if;
  insert into lctt_docs as d values (p_path, nullif(p_data, 'null'::jsonb), nextval('lctt_rev'))
    on conflict (path) do update set data = excluded.data, rev = nextval('lctt_rev') returning d.rev into r;
  return r;
end $$;
revoke all on function public.lctt_login(text, text), public.lctt_write(text, text, jsonb) from public;
grant execute on function public.lctt_login(text, text), public.lctt_write(text, text, jsonb) to anon, authenticated;

-- Save the passwords from the top, scrambled so nobody can read them back.
do $$
declare n text; pw text;
begin
  foreach n in array array['admin', 'red1', 'red2', 'blue1', 'blue2'] loop
    pw := current_setting('lctt.' || n);
    if pw = 'CHANGE-ME' or length(pw) < 8 then
      raise exception 'Set a password of 8 or more characters for % at the top, then press Run again.', n;
    end if;
    insert into public.lctt_scorers (name, hash) values (n, extensions.crypt(pw, extensions.gen_salt('bf', 10)))
      on conflict (name) do update set hash = excluded.hash, fails = 0, wait_until = null;
    delete from public.lctt_sessions where name = n;
  end loop;
end $$;
select 'LCTT is ready. Scorers: ' || string_agg(name, ', ' order by name) as result from public.lctt_scorers;
