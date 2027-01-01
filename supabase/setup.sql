-- Delaware Sports database setup. Paste all of this into Supabase > SQL Editor.
-- First time: change CHANGE-ME below to an admin password (8 characters or more), then press Run.
-- Updating: paste it as it is and press Run. The password, codes, PINs and scores all stay.
-- Forgot the password: put a new one below and press Run.

set ds.admin = 'CHANGE-ME';

-- Nothing below needs editing ------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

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
-- One 6-digit admin PIN per tournament, only if the admin makes one, and the sign-ins made with it.
create table if not exists public.ds_pins (cup text primary key, pin text not null check (pin ~ '^[0-9]{6}$'));
create table if not exists public.ds_pin_passes (
  token_hash text primary key, cup text not null references public.ds_pins on delete cascade, expires timestamptz not null
);
alter table public.ds_pins enable row level security;
alter table public.ds_pin_passes enable row level security;
revoke all on public.ds_pins, public.ds_pin_passes from public, anon, authenticated;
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

-- Changes the admin password. It needs the admin's sign-in and the current password, and signs out
-- every other device that used the old one. Wrong tries count like wrong sign-ins.
create or replace function public.ds_password(p_token text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s ds_scorers;
begin
  if not ds_is_admin(p_token) then raise exception 'signed_out' using errcode = '28000'; end if;
  if p_new is null or length(p_new) < 8 or octet_length(p_new) > 72 then return '{"error":"short"}'; end if;
  select * into s from ds_scorers where name = 'admin' for update;
  if s.wait_until > now() then return '{"error":"wait"}'; end if;
  if s.hash <> crypt(left(coalesce(p_old, ''), 72), s.hash) then
    update ds_scorers set fails = case when fails >= 7 then 0 else fails + 1 end,
      wait_until = case when fails >= 7 then now() + interval '1 minute' end where name = 'admin';
    return '{"error":"wrong"}';
  end if;
  update ds_scorers set hash = crypt(p_new, gen_salt('bf', 10)), fails = 0, wait_until = null where name = 'admin';
  delete from ds_sessions where name = 'admin' and token_hash <> encode(digest(p_token, 'sha256'), 'hex');
  return '{"ok":true}';
end $$;

-- The tournament a tournament admin's sign-in belongs to, or null.
create or replace function public.ds_pin_cup(p_token text) returns text
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select k.cup from ds_pin_passes k
    join ds_docs d on d.path = 'cups/' || k.cup and coalesce(d.data->>'gone', '') <> 'true'
    where k.expires > now() and k.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

-- The admin sees ('see'), makes or replaces ('new'), or switches off ('off') a tournament's admin PIN.
-- Replacing it or switching it off signs out everyone who used it.
create or replace function public.ds_pin_set(p_token text, p_cup text, p_do text default 'see') returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c text;
begin
  if not ds_is_admin(p_token) then raise exception 'signed_out' using errcode = '28000'; end if;
  if p_do is null or p_do not in ('see', 'new', 'off') or not exists (select 1 from ds_docs where path = 'cups/' || p_cup and coalesce(data->>'gone', '') <> 'true') then
    raise exception 'bad_data' using errcode = '22023';
  end if;
  if p_do <> 'see' then
    delete from ds_pins where cup = p_cup;
    delete from ds_tries where cup = 'pin:' || p_cup;
  end if;
  if p_do = 'new' then
    insert into ds_pins values (p_cup, (100000 + ('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % 900000)::text);
  end if;
  select pin into c from ds_pins where cup = p_cup;
  return c;
end $$;

-- Swap a tournament's admin PIN for a 30-day sign-in to that tournament only. Wrong tries pause like captain codes.
create or replace function public.ds_pin(p_cup text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare y ds_tries; t text; n int;
begin
  if not exists (select 1 from ds_docs where path = 'cups/' || p_cup and coalesce(data->>'gone', '') <> 'true') then return '{"error":"wrong"}'; end if;
  insert into ds_tries (cup) values ('pin:' || p_cup) on conflict do nothing;
  select * into y from ds_tries where cup = 'pin:' || p_cup for update;
  if y.wait_until > now() then return '{"error":"wait"}'; end if;
  if not exists (select 1 from ds_pins where cup = p_cup and pin = p_pin) then
    n := y.fails + 1;
    update ds_tries set fails = n, wait_until = case when n % 5 = 0 then now() + case n when 5 then interval '5 minutes' when 10 then interval '15 minutes' else interval '1 hour' end end where cup = 'pin:' || p_cup;
    return '{"error":"wrong"}';
  end if;
  update ds_tries set fails = 0, wait_until = null where cup = 'pin:' || p_cup;
  delete from ds_pin_passes where expires < now();
  t := encode(gen_random_bytes(24), 'hex');
  insert into ds_pin_passes values (encode(digest(t, 'sha256'), 'hex'), p_cup, now() + interval '30 days');
  return jsonb_build_object('token', t);
end $$;

-- Which tournament and team a captain's sign-in belongs to ('admin' for a tournament admin), or null.
create or replace function public.ds_who(p_key text) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('cup', k.cup, 'team', k.team) from ds_passes k
    join ds_docs d on d.path = 'cups/' || k.cup and coalesce(d.data->>'gone', '') <> 'true'
    where k.token_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex')
  union all select jsonb_build_object('cup', c, 'team', 'admin') from ds_pin_cup(p_key) c where c is not null;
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

-- The admin, or that tournament's admin, sees or changes a tournament's captain code. Changing it signs its captains out.
create or replace function public.ds_codes(p_token text, p_cup text, p_code text default null) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c text := p_code;
begin
  if not ds_is_admin(p_token) and ds_pin_cup(p_token) is distinct from p_cup then raise exception 'signed_out' using errcode = '28000'; end if;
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

-- The only way to change anything. The admin can change everything. A tournament admin can change everything
-- in their own tournament, but not create, delete or restore one, or choose which is live. A captain or vice captain
-- can change the scores and lineups of their tournament, and the players of their own team.
-- Once a tournament is marked as ended (done), only the admin can change it or reopen it.
-- In singles and doubles events the scorers use the same sign-in, as team a, whose list holds everyone.
create or replace function public.ds_write(p_token text, p_path text, p_data jsonb) returns bigint
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r bigint; boss boolean := ds_is_admin(p_token); own text; k jsonb; old jsonb; c text; t text;
begin
  if not boss then own := ds_pin_cup(p_token); end if;
  if not boss and own is null then k := ds_who(p_token); if k is null then raise exception 'signed_out' using errcode = '28000'; end if; end if;
  if p_path is null or p_data is null
     or p_path !~ '^(settings/app|cups/[a-z0-9]{1,20}|c/[a-z0-9]{1,20}/(teams/[ab]|matches/[a-z0-9]{1,12}))$'
     or jsonb_typeof(p_data) <> 'object' or length(p_data::text) > 4000 then
    raise exception 'bad_data' using errcode = '22023';
  end if;
  c := split_part(p_path, '/', 2); t := split_part(p_path, '/', 4);
  if own is not null then             -- their own tournament only
    if p_path !~ '^(cups|c)/' or c <> own or p_data ? 'gone' then raise exception 'admin_only' using errcode = '22023'; end if;
    boss := true;
  end if;
  if not boss and (p_path !~ '^c/' or c <> k->>'cup' or (p_path ~ '/teams/' and t <> k->>'team')) then
    raise exception 'admin_only' using errcode = '22023';
  end if;
  if own is not null or k is not null then      -- the row is locked, so a score cannot slip in while the tournament is being ended
    perform 1 from ds_docs where path = 'cups/' || c for update;
    if exists (select 1 from ds_docs where path = 'cups/' || c and data ? 'done') then
      raise exception 'ended' using errcode = '22023';
    end if;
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
revoke all on function public.ds_login(text, text), public.ds_write(text, text, jsonb), public.ds_who(text), public.ds_code(text, text, text), public.ds_codes(text, text, text), public.ds_is_admin(text), public.ds_password(text, text, text), public.ds_pin_cup(text), public.ds_pin_set(text, text, text), public.ds_pin(text, text) from public, anon, authenticated;
grant execute on function public.ds_login(text, text), public.ds_write(text, text, jsonb), public.ds_who(text), public.ds_code(text, text, text), public.ds_codes(text, text, text), public.ds_password(text, text, text), public.ds_pin_set(text, text, text), public.ds_pin(text, text) to anon, authenticated;

-- Save the admin password, scrambled so nobody can read it back. Left as CHANGE-ME, the password already set stays.
do $$
declare pw text := current_setting('ds.admin');
begin
  if pw = 'CHANGE-ME' and exists (select 1 from public.ds_scorers where name = 'admin') then return; end if;
  if pw = 'CHANGE-ME' or length(pw) < 8 then
    raise exception 'Set an admin password of 8 or more characters at the top, then press Run again.';
  end if;
  delete from public.ds_sessions;
  insert into public.ds_scorers (name, hash) values ('admin', extensions.crypt(pw, extensions.gen_salt('bf', 10)))
    on conflict (name) do update set hash = excluded.hash, fails = 0, wait_until = null;
end $$;
-- The 4-digit captain and scorer codes are retired: nobody can sign in with one, and old sign-ins stop working.
-- Captains and scorers use the tournament PIN.
revoke execute on function public.ds_code(text, text, text), public.ds_codes(text, text, text) from public, anon, authenticated;
delete from public.ds_codes;

notify pgrst, 'reload schema';
select 'Delaware Sports is ready.' as result;
