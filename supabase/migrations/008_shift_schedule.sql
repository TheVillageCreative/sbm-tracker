-- 008: Move a post and everything after it by the same number of days.
--
-- When the poster or a super admin moves a post's date, the site asks:
-- "Move the posts after it by the same amount too?" If yes, the site calls
-- shift_schedule(). It moves every post/intro that was on or after the old
-- date (the moved post itself is already saved), with its planned boost, and
-- optionally the edit due dates of items not yet approved. Then it runs
-- reflow_schedule() so posts still keep a free day and skip no-post days.
--
-- Posts that are fixed (Keep this date, posted, boost started, allowed
-- back-to-back) never move. Safe to run twice.

create or replace function public.shift_schedule(p_pin text, p_from date, p_days int, p_dues boolean default true)
returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0; m int := 0; floor_day date := (now() at time zone 'Africa/Nairobi')::date;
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

  -- The moved post's own edit due date goes along with it.
  if p_dues then
    update public.items
       set edit_due = greatest(edit_due + p_days, floor_day)
     where id = p_pin and edit_due is not null and public.stage_rank(stage) < 3;

    update public.items
       set edit_due = greatest(edit_due + p_days, floor_day)
     where type in ('reel','intro') and id <> p_pin and post_date >= p_from
       and edit_due is not null and public.stage_rank(stage) < 3
       and not public.item_is_fixed(id);
  end if;

  update public.items
     set boost_start = case when boost_start is null then null else boost_start + p_days end,
         post_date   = post_date + p_days
   where type in ('reel','intro') and id <> p_pin and post_date >= p_from
     and not public.item_is_fixed(id);
  get diagnostics n = row_count;

  perform set_config('app.reflow', '', true);
  m := public.reflow_schedule(p_pin);
  return n + m;
end $$;

revoke execute on function public.shift_schedule(text, date, int, boolean) from public, anon;
grant execute on function public.shift_schedule(text, date, int, boolean) to authenticated, service_role;
