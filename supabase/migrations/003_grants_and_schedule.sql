-- =====================================================================
-- 003: table permissions, a fix to the backend check, and the
-- self-adjusting schedule. Safe to run again. Run on TEST and LIVE.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permissions. New Supabase projects don't grant table access
-- automatically. Row Level Security still decides which rows each role
-- may see or change.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.items, public.spend, public.locks, public.settings, public.profiles to authenticated, service_role;
revoke all on public.items, public.spend, public.locks, public.settings, public.profiles from anon;
grant select on public.public_calendar, public.public_settings to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Fix: decide "backend" from the request's JWT, not current_user.
-- Inside security-definer functions current_user is always the owner,
-- which wrongly skipped the delete and lock checks.
-- ---------------------------------------------------------------------
create or replace function public.is_backend() returns boolean
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role'
$$;

-- ---------------------------------------------------------------------
-- Self-adjusting schedule
--   * Posts keep one free day between them on Ajuma's grid.
--   * Each intro posts on the same day as its series' first reel.
--   * Moving or adding a post pushes later posts along. Nothing moves earlier.
--   * Posted reels and boosts that have started stay where they are.
--   * A post that gets pushed into the pause jumps to the day after it,
--     unless its series may post in the pause (settings.pause_exempt).
--     A date someone chose inside the pause is left alone.
--   * A boost with a held-back start moves by the same number of days.
-- p_pin: the item just changed. It goes first when two posts share a day.
-- Returns how many other items moved.
-- ---------------------------------------------------------------------
create or replace function public.reflow_schedule(p_pin text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; prev date := null; d date; moved int := 0; n int;
  p_start date; p_end date; exempt text[];
begin
  if not public.is_backend() and coalesce(public.my_role(), '') not in ('superadmin','poster') then
    raise exception 'Only the poster or a super admin can move the schedule.';
  end if;
  select (pause ->> 0)::date, (pause ->> 1)::date, coalesce(pause_exempt, '{}')
    into p_start, p_end, exempt from public.settings where id = 1;

  for r in
    with base as (
      select i.*,
        case when i.type = 'intro' then coalesce(
          (select x.id from public.items x
            where x.series = i.series and x.type = 'reel' and x.post_date is not null
            order by x.post_date, x.id limit 1), i.id)
        else i.id end as slot
      from public.items i
      where i.type in ('reel','intro') and i.post_date is not null
    )
    select b.slot,
      max(b.post_date) filter (where b.id = b.slot) as slot_date,
      bool_or(public.stage_rank(b.stage) >= 5
              or public.boost_state_vals(b.id, b.type, b.post_date, b.boost_start, b.boost_days) not in ('none','planned')) as is_fixed,
      bool_and(b.series = any(exempt)) as is_exempt,
      bool_or(b.id = p_pin) as pinned,
      min(array_position(array['zeal','visits','jua','digital','money'], b.series)) as sorder,
      array_agg(b.id) as ids
    from base b
    group by b.slot
    order by slot_date, pinned desc, is_fixed desc, sorder, slot
  loop
    d := r.slot_date;
    if not r.is_fixed then
      if prev is not null and d < prev + 2 then d := prev + 2; end if;
      if d <> r.slot_date and not r.is_exempt and p_start is not null and d between p_start and p_end then
        d := p_end + 1;
      end if;
    end if;

    update public.items
       set boost_start = case when boost_start is null then null else boost_start + (d - post_date) end,
           post_date   = d,
           changed_at  = now()
     where id = any(r.ids) and post_date is distinct from d;
    get diagnostics n = row_count;
    if n > 0 then
      moved := moved + n - (case when p_pin = any(r.ids) then 1 else 0 end);
    end if;

    prev := greatest(coalesce(prev, d), d);
  end loop;
  return greatest(moved, 0);
end $$;

grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function public.reflow_schedule(text) from public, anon;
revoke execute on function public.boost_state(text) from public, anon;
revoke execute on function public.boost_state_vals(text,text,date,date,int) from public, anon;
grant execute on function public.reflow_schedule(text) to authenticated, service_role;
