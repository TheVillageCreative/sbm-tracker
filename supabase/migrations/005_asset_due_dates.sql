-- =====================================================================
-- 005: asset due dates follow the reels they're needed for.
--   * items.needed_for: 'first' or 'last' reel of the asset's series.
--   * An asset is due 2 days before that reel posts (earlier if that day is a
--     no-post day). If its due date is later than that, it's pulled earlier.
--     A due date that is already early enough is left alone.
--   * date_tbc now means "tentative": a super admin ticks it when they want.
--     All current dates are firm.
-- Safe to run again. Run on TEST and LIVE.
-- =====================================================================
alter table public.items add column if not exists needed_for text not null default ''
  check (needed_for in ('', 'first', 'last'));

update public.items set needed_for = 'first' where id in ('visits-endcredit-asset','money-intro-asset','money-outro-asset','jua-endcredit-asset') and needed_for = '';
update public.items set needed_for = 'last'  where id = 'visits-asante-asset' and needed_for = '';
update public.items set date_tbc = false where date_tbc;

-- The schedule fixer marks its own changes so the item rules let them through
-- (e.g. moving an asset's due date when the poster moves a reel).
-- Clients can't set this flag: set_config isn't exposed through the API.
create or replace function public.items_guard_reflow_bypass() returns boolean
language sql stable as $$ select coalesce(current_setting('app.reflow', true), '') = 'on' $$;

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
    when 'editor' then array['stage','notes','edit_due','waiting','title']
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
-- Self-adjusting schedule (replaces 004's version): posts as before,
-- then asset due dates are kept ahead of the reels they're needed for.
-- ---------------------------------------------------------------------
create or replace function public.reflow_schedule(p_pin text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; prev date := null; d date; t date; moved int := 0; n int;
  p_start date; p_end date; blocked date[]; fixed_days date[];
begin
  if not public.is_backend() and coalesce(public.my_role(), '') not in ('superadmin','poster') then
    raise exception 'Only the poster or a super admin can move the schedule.';
  end if;
  perform set_config('app.reflow', 'on', true);

  select case when jsonb_typeof(pause) = 'array' and jsonb_array_length(pause) = 2 then (pause ->> 0)::date end,
         case when jsonb_typeof(pause) = 'array' and jsonb_array_length(pause) = 2 then (pause ->> 1)::date end
    into p_start, p_end from public.settings where id = 1;
  blocked := public.no_post_days();
  fixed_days := array(select s.slot_date from public.schedule_slots(p_pin) s where s.is_fixed);

  for r in
    select * from public.schedule_slots(p_pin) s
    order by s.slot_date, s.pinned desc, s.is_fixed desc, s.sorder, s.slot
  loop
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
     where id = any(r.ids) and post_date is distinct from d;
    get diagnostics n = row_count;
    if n > 0 then
      moved := moved + n - (case when p_pin = any(r.ids) then 1 else 0 end);
    end if;

    prev := greatest(coalesce(prev, d), d);
  end loop;

  -- Assets: due at least 2 days before the reel they're needed for.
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
revoke execute on function public.boost_state(text) from public, anon;
revoke execute on function public.boost_state_vals(text,text,date,date,int) from public, anon;
grant execute on function public.reflow_schedule(text) to authenticated, service_role;

-- Pull any asset due dates that are currently too late.
select public.reflow_schedule();
