-- APPLIED to Project A (hfxpoeevktkbymnfovvk) after owner approval. Rewards live in Project B now.
-- Row counts were 0 before removal. Sign-up still creates the profile.
-- Re-running is safe (drop ... if exists).
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare base text; code text;
begin
  base := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if base !~ '^[a-z0-9_]{3,20}$' or exists (select 1 from public.profiles where username = base) then
    base := 'member' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.profiles (id, username, referral_code) values (new.id, base, code) on conflict (id) do nothing;
  return new;
end $$;
drop function if exists public.start_mining();
drop function if exists public.claim_mining();
drop function if exists public.claim_daily_reward();
drop function if exists public.settle_referral(uuid);
drop function if exists public.cfg();
drop table if exists public.wallet_transactions;
drop table if exists public.referrals;
drop table if exists public.daily_reward_claims;
drop table if exists public.mining_sessions;
drop table if exists public.wallets;
drop table if exists public.reward_config;
