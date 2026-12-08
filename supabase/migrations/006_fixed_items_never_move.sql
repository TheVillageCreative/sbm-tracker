-- =====================================================================
-- 006: fix. Posted items, kept dates and started boosts never move.
-- Before this, a posted intro could follow its first reel to a new date.
-- Safe to run again. Run on TEST and LIVE.
-- =====================================================================

create or replace function public.item_is_fixed(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select i.date_locked or public.stage_rank(i.stage) >= 5
         or public.boost_state_vals(i.id, i.type, i.post_date, i.boost_start, i.boost_days) not in ('none','planned')
         from public.items i where i.id = p_id), true)
$$;

-- An intro shares its series' first reel's day only while it can still move.
create or replace function public.schedule_slots(p_pin text)
returns table (slot text, slot_date date, is_fixed boolean, is_exempt boolean, pinned boolean, sorder int, ids text[])
language sql stable security definer set search_path = public as $$
  with base as (
    select i.*,
      case when i.type = 'intro' and not public.item_is_fixed(i.id) then coalesce(
        (select x.id from public.items x
          where x.series = i.series and x.type = 'reel' and x.post_date is not null
          order by x.post_date, x.id limit 1), i.id)
      else i.id end as slot
    from public.items i
    where i.type in ('reel','intro') and i.post_date is not null
  )
  select b.slot,
    max(b.post_date) filter (where b.id = b.slot),
    bool_or(public.item_is_fixed(b.id)) filter (where b.id = b.slot),
    bool_and(b.series = any(coalesce((select pause_exempt from public.settings where id = 1), '{}'))),
    bool_or(b.id = p_pin),
    min(array_position(array['zeal','visits','jua','digital','money'], b.series)),
    array_agg(b.id)
  from base b
  group by b.slot
$$;

-- Same as 005, but never moves an item that is fixed on its own.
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
     where id = any(r.ids) and post_date is distinct from d
       and not public.item_is_fixed(id);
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
revoke execute on function public.item_is_fixed(text) from public, anon;
revoke execute on function public.boost_state(text) from public, anon;
revoke execute on function public.boost_state_vals(text,text,date,date,int) from public, anon;
grant execute on function public.reflow_schedule(text) to authenticated, service_role;
