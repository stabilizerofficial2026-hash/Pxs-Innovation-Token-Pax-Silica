-- 07_support_bootstrap.sql — create the FIRST SUPER_ADMIN. Run ONCE, in the Supabase SQL Editor (owner access).
-- Steps:
--   1. Create an account in the PXS app with your own email and confirm it.
--   2. Replace REPLACE_WITH_YOUR_EMAIL below with that same email, then run this file.
-- It does nothing if a SUPER_ADMIN already exists. No password or secret is stored here.
insert into public.support_admin_roles (user_id, role)
select u.id, 'SUPER_ADMIN'
  from auth.users u
 where lower(u.email) = lower('REPLACE_WITH_YOUR_EMAIL')
   and u.email_confirmed_at is not null
   and not exists (select 1 from public.support_admin_roles where role = 'SUPER_ADMIN')
on conflict (user_id) do nothing;
