-- 009: Undo the last change, and edit due dates that follow moved posts.
--
-- 1. move_post(): used when a post's date changes (the post itself is
--    already saved). Optionally moves the posts after it by the same days
--    (like shift_schedule in 008). Edit due dates of videos not yet approved:
--      - post moved later: due date moves later by the same days (if p_dues)
--      - either way: a due date less than 2 days before posting moves earlier
--        to 2 days before, never before today.
--    Then reflow_schedule() keeps a free day between posts.
--
-- 2. Undo. Pressing Done on a card is wrapped in undo_begin() / undo_end(),
--    which save every item before and after. undo_apply() puts back only
--    what that Done changed, and skips anything changed again since or any
--    boost that has started. Each person can undo their own last change;
--    a super admin can also undo the last change by anyone.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. Moving a post
-- ---------------------------------------------------------------------
create or replace function public.move_post(p_pin text, p_from date, p_days int, p_all boolean default false, p_dues boolean default true)
returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0; m int := 0; today date := (now() at time zone 'Africa/Nairobi')::date; moved text[] := array[p_pin];
begin
  if not public.is_backend() and coalesce(public.my_role(), '') not in ('superadmin','poster') then
    raise exception 'Only the poster or a super admin can move the schedule.';
  end if;
  if p_from is null or p_days is null or p_days = 0 then
    return public.reflow_schedule(p_pin);
  end if;
  if abs(p_days) > 120 then
    raise exception 'That moves posts too far. Pick a closer date.';
  end if;
  perform set_config('app.reflow', 'on', true);

  if p_all then
    moved := moved || array(select id from public.items
       where type in ('reel','intro') and id <> p_pin and post_date >= p_from
         and not public.item_is_fixed(id));
    update public.items
       set boost_start = case when boost_start is null then null else boost_start + p_days end,
           post_date   = post_date + p_days
     where id = any(moved) and id <> p_pin;
    get diagnostics n = row_count;
  end if;

  -- Later: the editor keeps the same time.
  if p_days > 0 and p_dues then
    update public.items
       set edit_due = edit_due + p_days
     where id = any(moved) and edit_due is not null and public.stage_rank(stage) < 3;
  end if;

  perform set_config('app.reflow', '', true);
  m := public.reflow_schedule(p_pin);

  -- Either way: leave at least 2 days between the edit and posting.
  perform set_config('app.reflow', 'on', true);
  update public.items
     set edit_due = greatest(post_date - 2, today)
   where id = any(moved) and edit_due is not null and post_date is not null
     and public.stage_rank(stage) < 3 and edit_due > post_date - 2 and edit_due > today;
  perform set_config('app.reflow', '', true);

  return n + m;
end $$;

revoke execute on function public.move_post(text, date, int, boolean, boolean) from public, anon;
grant execute on function public.move_post(text, date, int, boolean, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Undo
-- ---------------------------------------------------------------------
create table if not exists public.undo_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_email text not null default '',
  label       text not null default '',
  before      jsonb not null,
  after       jsonb,
  changes     jsonb,
  created_at  timestamptz not null default now(),
  undone_at   timestamptz
);
create index if not exists undo_log_actor on public.undo_log (actor_id, id desc);
alter table public.undo_log enable row level security;
-- No policies: only the functions below read or write it.
revoke all on public.undo_log from anon, authenticated;

create or replace function public.items_snapshot() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(i.id, to_jsonb(i) - 'changed_at'), '{}') from public.items i
$$;

create or replace function public.undo_begin(p_label text) returns bigint
language plpgsql security definer set search_path = public as $$
declare g bigint;
begin
  if coalesce(public.my_role(), '') not in ('superadmin','poster','editor') then
    raise exception 'You can only view this tracker.';
  end if;
  insert into public.undo_log (actor_id, actor_email, label, before)
    values (auth.uid(), public.my_email(), left(coalesce(p_label, ''), 300), public.items_snapshot())
    returning id into g;
  delete from public.undo_log where created_at < now() - interval '30 days';
  return g;
end $$;

create or replace function public.undo_end(p_id bigint) returns int
language plpgsql security definer set search_path = public as $$
declare b jsonb; a jsonb; ch jsonb := '{}'; k text; c text; n int := 0;
begin
  select before into b from public.undo_log where id = p_id and actor_id = auth.uid() and after is null;
  if b is null then return 0; end if;
  a := public.items_snapshot();
  for k in select jsonb_object_keys(a) loop
    continue when not (b ? k);
    for c in select jsonb_object_keys(a -> k) loop
      if (a -> k -> c) is distinct from (b -> k -> c) then
        ch := jsonb_set(ch, array[k], coalesce(ch -> k, '{}') || jsonb_build_object(c, jsonb_build_array(b -> k -> c, a -> k -> c)));
        n := n + 1;
      end if;
    end loop;
  end loop;
  if n = 0 then
    delete from public.undo_log where id = p_id;
  else
    update public.undo_log set after = '{}', before = '{}', changes = ch where id = p_id;
  end if;
  return n;
end $$;

-- The change this person can undo: their own latest, or for a super admin
-- the latest by anyone. Nothing once it is undone or a week old.
create or replace function public.undo_peek()
returns table (id bigint, label text, actor_email text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select u.id, u.label, u.actor_email, u.created_at
  from public.undo_log u
  where u.changes is not null
    and u.id = (select max(x.id) from public.undo_log x
                where x.changes is not null
                  and (x.actor_id = auth.uid() or coalesce(public.my_role(), '') = 'superadmin'))
    and u.undone_at is null
    and u.created_at > now() - interval '7 days'
    and coalesce(public.my_role(), '') in ('superadmin','poster','editor')
$$;

create or replace function public.undo_apply(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  u record; k text; c text; pair jsonb; cur jsonb; st text; restored int := 0; skipped jsonb := '[]';
  started boolean;
begin
  if not exists (select 1 from public.undo_peek() p where p.id = p_id) then
    raise exception 'That change can''t be undone any more. Only the last change can be undone.';
  end if;
  select * into u from public.undo_log where id = p_id;
  perform set_config('app.reflow', 'on', true);
  for k in select jsonb_object_keys(u.changes) loop
    select to_jsonb(i) into cur from public.items i where i.id = k;
    if cur is null then
      skipped := skipped || jsonb_build_object('id', k, 'why', 'deleted');
      continue;
    end if;
    select public.boost_state_vals(i.id, i.type, i.post_date, i.boost_start, i.boost_days) not in ('none','planned')
      into started from public.items i where i.id = k;
    for c in select jsonb_object_keys(u.changes -> k) loop
      pair := u.changes -> k -> c;
      if (cur -> c) is distinct from (pair -> 1) then
        skipped := skipped || jsonb_build_object('id', k, 'why', 'changed');
        continue;
      end if;
      if started and c in ('post_date','boost_start','boost_days') then
        skipped := skipped || jsonb_build_object('id', k, 'why', 'boost');
        continue;
      end if;
      execute format('update public.items set %I = (jsonb_populate_record(null::public.items, $1)).%I where id = $2', c, c)
        using jsonb_build_object(c, pair -> 0), k;
      restored := restored + 1;
    end loop;
  end loop;
  perform set_config('app.reflow', '', true);
  update public.undo_log set undone_at = now() where id = p_id;
  return jsonb_build_object('restored', restored, 'skipped', skipped);
end $$;

revoke execute on function public.items_snapshot() from public, anon, authenticated;
revoke execute on function public.undo_begin(text) from public, anon;
revoke execute on function public.undo_end(bigint) from public, anon;
revoke execute on function public.undo_peek() from public, anon;
revoke execute on function public.undo_apply(bigint) from public, anon;
grant execute on function public.undo_begin(text) to authenticated;
grant execute on function public.undo_end(bigint) to authenticated;
grant execute on function public.undo_peek() to authenticated;
grant execute on function public.undo_apply(bigint) to authenticated;
