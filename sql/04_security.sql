-- 04_security.sql — row-level security and grants. Run before go-live.
alter table public.reward_config        enable row level security;
alter table public.profiles             enable row level security;
alter table public.wallets              enable row level security;
alter table public.mining_sessions      enable row level security;
alter table public.daily_reward_claims  enable row level security;
alter table public.referrals            enable row level security;
alter table public.wallet_transactions  enable row level security;

-- Reads: each user sees only their own rows. Settings are public.
drop policy if exists "config is public" on public.reward_config;
create policy "config is public" on public.reward_config
  for select to anon, authenticated using (true);

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists "own wallet" on public.wallets;
create policy "own wallet" on public.wallets
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own sessions" on public.mining_sessions;
create policy "own sessions" on public.mining_sessions
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own daily claims" on public.daily_reward_claims;
create policy "own daily claims" on public.daily_reward_claims
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own referrals" on public.referrals;
create policy "own referrals" on public.referrals
  for select to authenticated using (referrer_id = auth.uid() or referred_user_id = auth.uid());

drop policy if exists "own ledger" on public.wallet_transactions;
create policy "own ledger" on public.wallet_transactions
  for select to authenticated using (user_id = auth.uid());

-- No insert/update/delete policies: clients cannot write balances directly.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.reward_config to anon, authenticated;
grant select on public.profiles, public.wallets, public.mining_sessions,
                public.daily_reward_claims, public.referrals, public.wallet_transactions
  to authenticated;

-- Functions: only signed-in users may call the three game actions.
revoke all on function public.cfg() from public, anon, authenticated;
revoke all on function public.settle_referral(uuid) from public, anon, authenticated;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.start_mining() from public, anon;
revoke all on function public.claim_mining() from public, anon;
revoke all on function public.claim_daily_reward() from public, anon;
grant execute on function public.start_mining() to authenticated;
grant execute on function public.claim_mining() to authenticated;
grant execute on function public.claim_daily_reward() to authenticated;
