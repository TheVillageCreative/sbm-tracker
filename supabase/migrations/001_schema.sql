-- =====================================================================
-- Ajuma × SBM reel tracker: tables, roles, security rules, realtime.
-- Paste the whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again. Run the same file on TEST and on LIVE.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  id           int primary key default 1 check (id = 1),
  pool         numeric not null default 240000,
  tt_pct       numeric not null default 40,
  max_live     int     not null default 2,
  shares       jsonb   not null default '{"zeal":14,"visits":23,"jua":10,"digital":35,"money":18}',
  series_due   jsonb   not null default '{}',
  pause        jsonb   not null default '["2026-12-24","2027-01-02"]',
  pause_exempt text[]  not null default '{money}',
  link_live    boolean not null default false,
  changed_at   timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.items (
  id          text primary key,
  series      text not null check (series in ('zeal','visits','jua','digital','money')),
  type        text not null default 'reel' check (type in ('reel','intro','asset')),
  title       text not null default '',
  post_date   date,
  edit_due    date,
  date_tbc    boolean not null default false,
  posted_on   text[] not null default '{}',
  boosted_on  text not null default '',
  collab      text not null default '',
  stage       text not null default 'Editing',
  waiting     text not null default 'Editor',
  approvals   jsonb not null default '{}',
  boost_start date,
  boost_days  int not null default 0 check (boost_days between 0 and 60),
  notes       text not null default '',
  changed_at  timestamptz not null default now()
);

create table if not exists public.spend (
  item_id      text primary key references public.items(id) on delete cascade,
  spent_ig     numeric not null default 0 check (spent_ig >= 0),
  spent_tt     numeric not null default 0 check (spent_tt >= 0),
  spend_note   text not null default '',
  submitted_at timestamptz,
  submitted_by uuid
);

create table if not exists public.locks (
  item_id   text primary key references public.items(id) on delete restrict,
  locked_at timestamptz not null default now(),
  locked_by uuid,
  plan      numeric not null default 0,
  spent     numeric not null default 0
);

-- The team list. A role belongs to an email; user_id is linked automatically
-- when the login exists (or as soon as it is created).
create table if not exists public.profiles (
  email      text primary key,
  role       text not null check (role in ('superadmin','poster','editor','sbm')),
  user_id    uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where user_id = auth.uid() limit 1
$$;

create or replace function public.nairobi_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Nairobi')::date $$;

create or replace function public.stage_rank(s text) returns int
language sql immutable as $$
  select case s
    when 'Editing' then 0 when 'Ready for review' then 1 when 'Internal review' then 1
    when 'Changes needed' then 1 when 'Approved' then 3 when 'Scheduled' then 4
    when 'Posted' then 5 when 'Boosted' then 6 else 0 end
$$;

create or replace function public.stages_for(t text) returns text[]
language sql immutable as $$
  select case t
    when 'intro' then array['Editing','Internal review','Changes needed','Approved','Scheduled','Posted']
    when 'asset' then array['Editing','Internal review','Changes needed','Approved']
    else array['Editing','Ready for review','Changes needed','Approved','Scheduled','Posted','Boosted'] end
$$;

create or replace function public.approvers_for(p_series text, p_type text) returns text[]
language sql immutable as $$
  select case
    when p_type <> 'reel'    then array['Village']
    when p_series = 'zeal'   then array['SBM','Zeal Scents']
    when p_series = 'jua'    then array['SBM','Jua by Agar']
    else array['SBM'] end
$$;

create or replace function public.link_is_live() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select link_live from public.settings where id = 1), false)
$$;

-- Boost lifecycle: none | planned | running | awaiting | submitted | locked
create or replace function public.boost_state_vals(p_id text, p_type text, p_post date, p_start date, p_days int)
returns text language plpgsql stable security definer set search_path = public as $$
declare s date; e date; t date := public.nairobi_today();
begin
  if p_type <> 'reel' or coalesce(p_days,0) <= 0 or p_post is null then return 'none'; end if;
  if exists (select 1 from public.locks where item_id = p_id) then return 'locked'; end if;
  s := greatest(coalesce(p_start, p_post + 1), p_post + 1);
  e := s + p_days - 1;
  if t < s then return 'planned'; end if;
  if t <= e then return 'running'; end if;
  if exists (select 1 from public.spend where item_id = p_id and submitted_at is not null) then return 'submitted'; end if;
  return 'awaiting';
end $$;

create or replace function public.boost_state(p_id text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select public.boost_state_vals(id, type, post_date, boost_start, boost_days)
                   from public.items where id = p_id), 'none')
$$;

-- True for the dashboard SQL editor (no JWT) and the service-role import script.
-- Reads the request's JWT, not current_user, so it is also right inside security-definer functions.
create or replace function public.is_backend() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role'
$$;

-- ---------------------------------------------------------------------
-- Item rules (who may change which columns, approval gate, boosts)
-- ---------------------------------------------------------------------
create or replace function public.items_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  r text; changed text[]; allowed text[]; bad text[];
  rank_old int; rank_new int; miss text[]; st text;
begin
  if public.is_backend() then return new; end if;
  r := public.my_role();
  if r is null or r not in ('superadmin','poster','editor') then
    raise exception 'You can only view this tracker.';
  end if;

  select coalesce(array_agg(n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n
  where n.value is distinct from (to_jsonb(old) -> n.key) and n.key <> 'changed_at';

  if 'id' = any(changed) then raise exception 'An item''s id can''t change.'; end if;

  allowed := case r
    when 'editor' then array['stage','notes','edit_due','date_tbc','waiting','title']
    when 'poster' then array['post_date','stage','boost_start','boost_days','waiting']
    else null end;
  if allowed is not null then
    bad := array(select unnest(changed) except select unnest(allowed));
    if cardinality(bad) > 0 then
      raise exception 'Your role can''t change: %', array_to_string(bad, ', ');
    end if;
  end if;
  if r = 'editor' and 'title' = any(changed) and new.type <> 'asset' then
    raise exception 'Editors can rename assets only.';
  end if;

  rank_old := public.stage_rank(old.stage);
  rank_new := public.stage_rank(new.stage);

  if 'stage' = any(changed) then
    if not (new.stage = any(public.stages_for(new.type))) then
      raise exception '"%" isn''t a stage for this item.', new.stage;
    end if;
    if r = 'editor' and (rank_old >= 3 or rank_new >= 3) then
      raise exception 'Editors can move the stage up to review only.';
    end if;
    if r = 'poster' and (rank_old < 3 or rank_new < 3) then
      raise exception 'The poster can change the stage once it is Approved.';
    end if;
    if new.series = 'digital' and new.type = 'reel' and rank_new >= 4 and not public.link_is_live() then
      raise exception 'Digital reels can''t be scheduled or posted until the onboarding link is live.';
    end if;
  end if;

  -- Approval gate
  if ('stage' = any(changed) or 'approvals' = any(changed)) and rank_new >= 3 then
    miss := array(select a from unnest(public.approvers_for(new.series, new.type)) a
                  where coalesce(new.approvals -> a, 'false'::jsonb) <> 'true'::jsonb);
    if cardinality(miss) > 0 then
      raise exception 'Needs approval from % first.', array_to_string(miss, ' and ');
    end if;
  end if;
  if 'approvals' = any(changed) and rank_old >= 5 then
    if exists (select 1 from jsonb_each(old.approvals) o
               where o.value = 'true'::jsonb
                 and coalesce(new.approvals -> o.key, 'false'::jsonb) <> 'true'::jsonb) then
      raise exception 'Approvals can''t be removed once it is posted.';
    end if;
  end if;

  -- Boost: starts the day after posting at the earliest; frozen once started
  if ('boost_start' = any(changed) or 'post_date' = any(changed))
     and new.boost_start is not null and new.post_date is not null and new.boost_start <= new.post_date then
    raise exception 'A boost starts the day after posting at the earliest.';
  end if;
  if 'boost_start' = any(changed) or 'boost_days' = any(changed) or 'post_date' = any(changed) then
    st := public.boost_state_vals(old.id, old.type, old.post_date, old.boost_start, old.boost_days);
    if st = 'locked' then
      raise exception 'This boost is locked. A super admin has to unlock it first.';
    elsif st in ('running','awaiting','submitted') then
      raise exception 'This boost has started, so its dates and days can''t change.';
    end if;
  end if;

  new.changed_at := now();
  return new;
end $$;

drop trigger if exists items_guard on public.items;
create trigger items_guard before update on public.items
  for each row execute function public.items_guard();

create or replace function public.items_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_backend() then return old; end if;
  if exists (select 1 from public.locks where item_id = old.id) then
    raise exception 'Locked reels can''t be deleted.';
  end if;
  if exists (select 1 from public.spend where item_id = old.id and spent_ig + spent_tt > 0) then
    raise exception 'This reel has spend entered, so it can''t be deleted.';
  end if;
  return old;
end $$;

drop trigger if exists items_delete_guard on public.items;
create trigger items_delete_guard before delete on public.items
  for each row execute function public.items_delete_guard();

-- ---------------------------------------------------------------------
-- Spend and lock rules
-- ---------------------------------------------------------------------
create or replace function public.spend_guard() returns trigger
language plpgsql set search_path = public as $$
declare st text;
begin
  if public.is_backend() then return new; end if;
  if coalesce(public.my_role(), '') not in ('superadmin','poster') then
    raise exception 'Only the poster or a super admin can enter spend.';
  end if;
  st := public.boost_state(new.item_id);
  if st = 'locked' then raise exception 'This spend is locked. A super admin has to unlock it first.'; end if;
  if st not in ('awaiting','submitted') then raise exception 'Spend opens the day after the boost ends.'; end if;
  if tg_op = 'UPDATE' and new.item_id <> old.item_id then raise exception 'Can''t move spend to another reel.'; end if;
  if new.submitted_at is not null and (tg_op = 'INSERT' or new.submitted_at is distinct from old.submitted_at) then
    new.submitted_at := now();
    new.submitted_by := auth.uid();
  end if;
  return new;
end $$;

drop trigger if exists spend_guard on public.spend;
create trigger spend_guard before insert or update on public.spend
  for each row execute function public.spend_guard();

create or replace function public.locks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_backend() then return new; end if;
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'Only a super admin can lock spend.'; end if;
  if public.boost_state(new.item_id) <> 'submitted' then
    raise exception 'The poster has to submit spend before it can be locked.';
  end if;
  new.locked_at := now();
  new.locked_by := auth.uid();
  new.spent := coalesce((select spent_ig + spent_tt from public.spend where item_id = new.item_id), 0);
  return new;
end $$;

drop trigger if exists locks_guard on public.locks;
create trigger locks_guard before insert on public.locks
  for each row execute function public.locks_guard();

-- ---------------------------------------------------------------------
-- Team list rules
-- ---------------------------------------------------------------------
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.role = 'superadmin'
     and (tg_op = 'DELETE' or new.role <> 'superadmin')
     and (select count(*) from public.profiles where role = 'superadmin') <= 1 then
    raise exception 'There must be at least one super admin.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.email := lower(trim(new.email));
  if tg_op = 'INSERT' or new.email is distinct from old.email then
    new.user_id := (select id from auth.users where lower(email) = new.email limit 1);
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update or delete on public.profiles
  for each row execute function public.profiles_guard();

-- When a login is created in the dashboard, link it to its team row.
create or replace function public.link_new_login() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set user_id = new.id where email = lower(new.email);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.link_new_login();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.items    enable row level security;
alter table public.spend    enable row level security;
alter table public.locks    enable row level security;
alter table public.settings enable row level security;
alter table public.profiles enable row level security;

-- New Supabase projects don't grant table access automatically, so grant it here.
-- Row Level Security below still decides which rows each role may see or change.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.items, public.spend, public.locks, public.settings, public.profiles to authenticated, service_role;
revoke all on public.items, public.spend, public.locks, public.settings, public.profiles from anon;
grant execute on all functions in schema public to authenticated, service_role;

drop policy if exists items_select on public.items;
drop policy if exists items_update on public.items;
drop policy if exists items_insert on public.items;
drop policy if exists items_delete on public.items;
create policy items_select on public.items for select to authenticated using (public.my_role() is not null);
create policy items_update on public.items for update to authenticated
  using (public.my_role() in ('superadmin','poster','editor'))
  with check (public.my_role() in ('superadmin','poster','editor'));
create policy items_insert on public.items for insert to authenticated with check (public.my_role() = 'superadmin');
create policy items_delete on public.items for delete to authenticated using (public.my_role() = 'superadmin');

drop policy if exists spend_select on public.spend;
drop policy if exists spend_insert on public.spend;
drop policy if exists spend_update on public.spend;
drop policy if exists spend_delete on public.spend;
create policy spend_select on public.spend for select to authenticated
  using (public.my_role() in ('superadmin','poster','sbm'));
create policy spend_insert on public.spend for insert to authenticated
  with check (public.my_role() in ('superadmin','poster') and public.boost_state(item_id) in ('awaiting','submitted'));
create policy spend_update on public.spend for update to authenticated
  using (public.my_role() in ('superadmin','poster') and public.boost_state(item_id) in ('awaiting','submitted'))
  with check (public.my_role() in ('superadmin','poster') and public.boost_state(item_id) in ('awaiting','submitted'));
create policy spend_delete on public.spend for delete to authenticated using (public.my_role() = 'superadmin');

drop policy if exists locks_select on public.locks;
drop policy if exists locks_insert on public.locks;
drop policy if exists locks_update on public.locks;
drop policy if exists locks_delete on public.locks;
create policy locks_select on public.locks for select to authenticated
  using (public.my_role() in ('superadmin','poster','sbm'));
create policy locks_insert on public.locks for insert to authenticated with check (public.my_role() = 'superadmin');
create policy locks_update on public.locks for update to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');
create policy locks_delete on public.locks for delete to authenticated using (public.my_role() = 'superadmin');

drop policy if exists settings_select on public.settings;
drop policy if exists settings_update on public.settings;
create policy settings_select on public.settings for select to authenticated using (public.my_role() is not null);
create policy settings_update on public.settings for update to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');

drop policy if exists profiles_select on public.profiles;
drop policy if exists profiles_insert on public.profiles;
drop policy if exists profiles_update on public.profiles;
drop policy if exists profiles_delete on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.my_role() = 'superadmin');
create policy profiles_insert on public.profiles for insert to authenticated with check (public.my_role() = 'superadmin');
create policy profiles_update on public.profiles for update to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');
create policy profiles_delete on public.profiles for delete to authenticated using (public.my_role() = 'superadmin');

-- ---------------------------------------------------------------------
-- Public (not logged in): calendar only. No stages, notes, approvers or money.
-- These views run as their owner, so anon reads them without reading the tables.
-- ---------------------------------------------------------------------
create or replace view public.public_calendar as
  select id, series, type, post_date, boost_start, boost_days, posted_on, boosted_on
  from public.items where type in ('reel','intro');

create or replace view public.public_settings as
  select pause, pause_exempt, max_live from public.settings where id = 1;

grant select on public.public_calendar, public.public_settings to anon, authenticated, service_role;

revoke execute on function public.boost_state(text) from public, anon;
revoke execute on function public.boost_state_vals(text,text,date,date,int) from public, anon;
grant execute on function public.boost_state(text) to authenticated;
grant execute on function public.boost_state_vals(text,text,date,date,int) to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: changes show for everyone straight away
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['items','spend','locks','settings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
