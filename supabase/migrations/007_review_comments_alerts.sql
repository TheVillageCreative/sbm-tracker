-- =====================================================================
-- 007: video review, comments, in-site alerts, and "post anyway".
--   * items.review_link / release_link: Google Drive links added by the editor.
--   * review_links: every review link a reel has had (version history).
--   * comments: anyone signed in can comment; editor or super admin marks
--     them addressed.
--   * events + event_seen: what changed, so each person gets alerts.
--   * items.close_ok: a super admin let this post sit a day from another.
-- Safe to run again. Run on TEST and LIVE.
-- =====================================================================

alter table public.items add column if not exists review_link  text not null default '';
alter table public.items add column if not exists release_link text not null default '';
alter table public.items add column if not exists close_ok     boolean not null default false;

create table if not exists public.review_links (
  id         bigint generated always as identity primary key,
  item_id    text not null references public.items(id) on delete cascade,
  url        text not null,
  added_by   text not null default '',
  added_at   timestamptz not null default now()
);

create table if not exists public.comments (
  id             bigint generated always as identity primary key,
  item_id        text not null references public.items(id) on delete cascade,
  body           text not null check (length(trim(body)) > 0 and length(body) <= 4000),
  video_time     text not null default '',
  link_url       text not null default '',
  author_id      uuid,
  author_email   text not null default '',
  author_role    text not null default '',
  created_at     timestamptz not null default now(),
  addressed_at   timestamptz,
  addressed_by   text not null default ''
);

create table if not exists public.events (
  id          bigint generated always as identity primary key,
  item_id     text references public.items(id) on delete cascade,
  kind        text not null,
  data        jsonb not null default '{}',
  actor_email text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists events_created_at on public.events (created_at desc);

create table if not exists public.event_seen (
  user_id  uuid not null default auth.uid(),
  event_id bigint not null references public.events(id) on delete cascade,
  seen_at  timestamptz not null default now(),
  primary key (user_id, event_id)
);

create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.log_event(p_item text, p_kind text, p_data jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.events (item_id, kind, data, actor_email) values (p_item, p_kind, coalesce(p_data, '{}'), public.my_email())
$$;

-- ---------------------------------------------------------------------
-- Item rules: as 005, plus the new link fields for the editor and
-- close_ok for super admins only.
-- ---------------------------------------------------------------------
create or replace function public.items_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  r text; changed text[]; allowed text[]; bad text[];
  rank_old int; rank_new int; miss text[]; st text;
begin
  if public.is_backend() or public.items_guard_reflow_bypass() then
    new.changed_at := now();
    return new;
  end if;
  r := public.my_role();
  if r is null or r not in ('superadmin','poster','editor') then
    raise exception 'You can only view this tracker.';
  end if;

  select coalesce(array_agg(n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n
  where n.value is distinct from (to_jsonb(old) -> n.key) and n.key <> 'changed_at';

  if 'id' = any(changed) then raise exception 'An item''s id can''t change.'; end if;

  allowed := case r
    when 'editor' then array['stage','notes','edit_due','waiting','title','review_link','release_link']
    when 'poster' then array['post_date','date_locked','stage','boost_start','boost_days','waiting']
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
  if ('review_link' = any(changed) and new.review_link <> '' and new.review_link !~* '^https?://')
     or ('release_link' = any(changed) and new.release_link <> '' and new.release_link !~* '^https?://') then
    raise exception 'Links must start with https://';
  end if;

  if 'post_date' = any(changed) and new.post_date = any(public.no_post_days()) then
    raise exception 'Nobody posts on %. Pick another day.', to_char(new.post_date, 'FMDD Mon');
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

-- ---------------------------------------------------------------------
-- Events: written by the database, so they can't be faked.
-- ---------------------------------------------------------------------
create or replace function public.items_events() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_backend() then return new; end if;  -- imports and SQL fixes don't raise alerts
  if tg_op = 'INSERT' then
    perform public.log_event(new.id, 'item_added', jsonb_build_object('type', new.type, 'post_date', new.post_date, 'edit_due', new.edit_due));
    return new;
  end if;
  if new.edit_due is distinct from old.edit_due then
    perform public.log_event(new.id, 'due_changed', jsonb_build_object('old', old.edit_due, 'new', new.edit_due));
  end if;
  if new.review_link is distinct from old.review_link and new.review_link <> '' then
    insert into public.review_links (item_id, url, added_by) values (new.id, new.review_link, public.my_email());
    perform public.log_event(new.id, 'review_ready', jsonb_build_object('url', new.review_link));
  end if;
  if new.release_link is distinct from old.release_link and new.release_link <> '' then
    perform public.log_event(new.id, 'release_ready', jsonb_build_object('url', new.release_link, 'post_date', new.post_date));
  end if;
  if public.stage_rank(new.stage) >= 3 and public.stage_rank(old.stage) < 3 then
    perform public.log_event(new.id, 'approved', '{}');
  end if;
  return new;
end $$;

drop trigger if exists items_events on public.items;
create trigger items_events after insert or update on public.items
  for each row execute function public.items_events();

create or replace function public.spend_events() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.submitted_at is not null and (tg_op = 'INSERT' or new.submitted_at is distinct from old.submitted_at) then
    perform public.log_event(new.item_id, 'spend_submitted', jsonb_build_object('total', new.spent_ig + new.spent_tt));
  end if;
  return new;
end $$;

drop trigger if exists spend_events on public.spend;
create trigger spend_events after insert or update on public.spend
  for each row execute function public.spend_events();

-- ---------------------------------------------------------------------
-- Comments: author is filled in by the database. Only "addressed" can
-- change afterwards, by the editor or a super admin.
-- ---------------------------------------------------------------------
create or replace function public.comments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_backend() then return new; end if;
  if tg_op = 'INSERT' then
    if public.my_role() is null then raise exception 'Sign in to comment.'; end if;
    new.author_id := auth.uid();
    new.author_email := public.my_email();
    new.author_role := public.my_role();
    new.created_at := now();
    new.addressed_at := null; new.addressed_by := '';
    new.link_url := coalesce((select review_link from public.items where id = new.item_id), '');
    return new;
  end if;
  if coalesce(public.my_role(), '') not in ('editor','superadmin') then
    raise exception 'Only the editor or a super admin can mark comments as addressed.';
  end if;
  if new.body is distinct from old.body or new.item_id is distinct from old.item_id
     or new.author_email is distinct from old.author_email or new.created_at is distinct from old.created_at then
    raise exception 'Comments can''t be edited, only marked as addressed.';
  end if;
  if new.addressed_at is not null and old.addressed_at is null then
    new.addressed_at := now(); new.addressed_by := public.my_email();
  elsif new.addressed_at is null then
    new.addressed_by := '';
  end if;
  return new;
end $$;

drop trigger if exists comments_guard on public.comments;
create trigger comments_guard before insert or update on public.comments
  for each row execute function public.comments_guard();

create or replace function public.comments_events() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.log_event(new.item_id, 'comment_added',
    jsonb_build_object('comment_id', new.id, 'author', new.author_email, 'role', new.author_role, 'excerpt', left(new.body, 140)));
  return new;
end $$;

drop trigger if exists comments_events on public.comments;
create trigger comments_events after insert on public.comments
  for each row execute function public.comments_events();

-- ---------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------
alter table public.review_links enable row level security;
alter table public.comments     enable row level security;
alter table public.events       enable row level security;
alter table public.event_seen   enable row level security;

grant select, insert, update, delete on public.review_links, public.comments, public.events, public.event_seen to authenticated, service_role;
revoke all on public.review_links, public.comments, public.events, public.event_seen from anon;

drop policy if exists review_links_select on public.review_links;
create policy review_links_select on public.review_links for select to authenticated using (public.my_role() is not null);

drop policy if exists comments_select on public.comments;
drop policy if exists comments_insert on public.comments;
drop policy if exists comments_update on public.comments;
drop policy if exists comments_delete on public.comments;
create policy comments_select on public.comments for select to authenticated using (public.my_role() is not null);
create policy comments_insert on public.comments for insert to authenticated with check (public.my_role() is not null);
create policy comments_update on public.comments for update to authenticated
  using (public.my_role() in ('editor','superadmin')) with check (public.my_role() in ('editor','superadmin'));
create policy comments_delete on public.comments for delete to authenticated using (public.my_role() = 'superadmin');

drop policy if exists events_select on public.events;
create policy events_select on public.events for select to authenticated using (public.my_role() is not null);

drop policy if exists event_seen_all on public.event_seen;
create policy event_seen_all on public.event_seen for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- Schedule: a post a super admin allowed to sit next to another keeps its
-- date, and doesn't push its neighbours. Same as 006 otherwise.
-- ---------------------------------------------------------------------
create or replace function public.item_is_fixed(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select i.date_locked or i.close_ok or public.stage_rank(i.stage) >= 5
         or public.boost_state_vals(i.id, i.type, i.post_date, i.boost_start, i.boost_days) not in ('none','planned')
         from public.items i where i.id = p_id), true)
$$;

create or replace function public.reflow_schedule(p_pin text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; prev date := null; d date; t date; moved int := 0; n int;
  p_start date; p_end date; blocked date[]; fixed_days date[]; close_slots text[];
begin
  if not public.is_backend() and coalesce(public.my_role(), '') not in ('superadmin','poster') then
    raise exception 'Only the poster or a super admin can move the schedule.';
  end if;
  perform set_config('app.reflow', 'on', true);

  select case when jsonb_typeof(pause) = 'array' and jsonb_array_length(pause) = 2 then (pause ->> 0)::date end,
         case when jsonb_typeof(pause) = 'array' and jsonb_array_length(pause) = 2 then (pause ->> 1)::date end
    into p_start, p_end from public.settings where id = 1;
  blocked := public.no_post_days();
  close_slots := array(select id from public.items where close_ok);
  fixed_days := array(select s.slot_date from public.schedule_slots(p_pin) s where s.is_fixed and not (s.slot = any(close_slots)));

  for r in
    select * from public.schedule_slots(p_pin) s
    order by s.slot_date, s.pinned desc, s.is_fixed desc, s.sorder, s.slot
  loop
    -- An allowed exception keeps its day and doesn't count for spacing.
    continue when r.slot = any(close_slots);
    d := r.slot_date;
    if not r.is_fixed then
      if prev is not null and d < prev + 2 then d := prev + 2; end if;
      loop
        exit when not (
          d = any(blocked)
          or (d <> r.slot_date and not r.is_exempt and p_start is not null and d between p_start and p_end)
          or exists (select 1 from unnest(fixed_days) f where abs(d - f) < 2)
        );
        d := d + 1;
      end loop;
    end if;

    update public.items
       set boost_start = case when boost_start is null then null else boost_start + (d - post_date) end,
           post_date   = d
     where id = any(r.ids) and post_date is distinct from d
       and not public.item_is_fixed(id);
    get diagnostics n = row_count;
    if n > 0 then
      moved := moved + n - (case when p_pin = any(r.ids) then 1 else 0 end);
    end if;

    prev := greatest(coalesce(prev, d), d);
  end loop;

  for r in
    select a.id, a.series, a.edit_due, a.needed_for from public.items a
    where a.type = 'asset' and a.needed_for in ('first','last') and public.stage_rank(a.stage) < 3
  loop
    select case when r.needed_for = 'first' then min(x.post_date) else max(x.post_date) end into t
      from public.items x where x.series = r.series and x.type = 'reel' and x.post_date is not null;
    continue when t is null;
    d := t - 2;
    while d = any(blocked) loop d := d - 1; end loop;
    if r.edit_due is null or r.edit_due > d then
      update public.items set edit_due = d where id = r.id;
      moved := moved + 1;
    end if;
  end loop;

  perform set_config('app.reflow', '', true);
  return greatest(moved, 0);
end $$;

grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function public.reflow_schedule(text) from public, anon;
revoke execute on function public.schedule_slots(text) from public, anon;
revoke execute on function public.item_is_fixed(text) from public, anon;
revoke execute on function public.boost_state(text) from public, anon;
revoke execute on function public.boost_state_vals(text,text,date,date,int) from public, anon;
revoke execute on function public.log_event(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.reflow_schedule(text) to authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['comments','events','review_links'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
