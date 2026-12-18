-- 010: The intro posts the day BEFORE its series' first reel.
--
-- Before: an intro posted on the same day as the series' first reel.
-- Now:    intro on day X, Reel 1 on day X+1, then the usual free day
--         between posts. The intro itself keeps a free day after the post
--         before it.
-- Never moves an intro into the past: if Reel 1 is today or later and the
-- day before it has gone, Reel 1 moves on (intro today, Reel 1 tomorrow).
-- A series whose Reel 1 is already in the past is left alone. Fixed posts
-- (posted, kept date, boost started) never move. Same as 007 otherwise.
--
-- At the end it runs the schedule once, so upcoming intros move to the day
-- before their first reel. Safe to run twice.

-- Is a day unusable for a post? No-post day, inside the pause, or right
-- next to a fixed post.
create or replace function public.slot_day_bad(x date, orig date, exempt boolean, p_start date, p_end date, blocked date[], fixed_days date[])
returns boolean language sql immutable as $$
  select x = any(blocked)
      or (x <> orig and not exempt and p_start is not null and x between p_start and p_end)
      or exists (select 1 from unnest(fixed_days) f where abs(x - f) < 2)
$$;

create or replace function public.reflow_schedule(p_pin text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; prev date := null; d date; t date; moved int := 0; n int; lead int;
  has_intro boolean; today date := (now() at time zone 'Africa/Nairobi')::date;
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
    -- A slot with a movable intro: the intro takes the day before the reel.
    has_intro := exists (select 1 from public.items i where i.id = any(r.ids) and i.type = 'intro'
                           and i.id <> r.slot and not public.item_is_fixed(i.id));
    if not r.is_fixed then
      lead := case when has_intro and r.slot_date >= today then 1 else 0 end;
      if lead = 1 and d < today + 1 then d := today + 1; end if;
      if prev is not null and d - lead < prev + 2 then d := prev + 2 + lead; end if;
      loop
        exit when not (
          public.slot_day_bad(d, r.slot_date, r.is_exempt, p_start, p_end, blocked, fixed_days)
          or (lead = 1 and public.slot_day_bad(d - 1, r.slot_date, r.is_exempt, p_start, p_end, blocked, fixed_days))
        );
        d := d + 1;
      end loop;
    else
      lead := case when has_intro and d - 1 >= today and not (d - 1 = any(blocked)) then 1 else 0 end;
    end if;

    update public.items
       set boost_start = case when boost_start is null then null else boost_start + (d - post_date) end,
           post_date   = d
     where id = any(r.ids) and type <> 'intro' and post_date is distinct from d
       and not public.item_is_fixed(id);
    get diagnostics n = row_count;
    if n > 0 then
      moved := moved + n - (case when p_pin = any(r.ids) then 1 else 0 end);
    end if;
    if has_intro then
      update public.items
         set post_date = d - lead
       where id = any(r.ids) and type = 'intro' and post_date is distinct from d - lead
         and not public.item_is_fixed(id);
      get diagnostics n = row_count;
      moved := moved + n;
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

revoke execute on function public.reflow_schedule(text) from public, anon;
grant execute on function public.reflow_schedule(text) to authenticated, service_role;

-- Put upcoming intros on the day before their first reel now.
select public.reflow_schedule();
