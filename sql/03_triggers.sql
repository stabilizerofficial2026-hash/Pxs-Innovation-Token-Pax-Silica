-- 03_triggers.sql — create the profile and wallet when a user signs up.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  base text;
  code text;
begin
  base := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if base !~ '^[a-z0-9_]{3,20}$' or exists (select 1 from public.profiles where username = base) then
    base := 'member' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));  -- built-in, no pgcrypto needed here

  insert into public.profiles (id, username, referral_code)
  values (new.id, base, code)
  on conflict (id) do nothing;
  insert into public.wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();
