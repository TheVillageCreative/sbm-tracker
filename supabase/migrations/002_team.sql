-- =====================================================================
-- The team list: who gets which role. Safe to run again.
-- Logins are linked automatically, whether they were created before or after.
-- =====================================================================
insert into public.profiles (email, role) values
  ('max@villagecreativegroup.com',        'superadmin'),
  ('emmanuel@villagecreativegroup.com',   'superadmin'),
  ('danniella@villagecreativegroup.com',  'poster'),
  ('raphaelomumbo@gmail.com',             'editor'),
  ('ikamagraphics@gmail.com',             'editor'),
  ('charlene.kibenwa@sbmbank.co.ke',      'sbm'),
  ('joanne.karanja@sbmbank.co.ke',        'sbm'),
  ('magdalene.mulandi@sbmbank.co.ke',     'sbm')
on conflict (email) do update set role = excluded.role;

-- Link any logins that already exist.
update public.profiles p set user_id = u.id
from auth.users u
where lower(u.email) = p.email and p.user_id is distinct from u.id;

-- Check: all 8 people, their role, and whether their login exists yet.
select email, role, (user_id is not null) as has_login
from public.profiles
order by case role when 'superadmin' then 1 when 'poster' then 2 when 'editor' then 3 else 4 end, email;
