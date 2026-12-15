-- PROJECT B security. No browser role can read or write anything here.
alter table public.reward_config        enable row level security;
alter table public.player_accounts      enable row level security;
alter table public.wallets              enable row level security;
alter table public.mining_sessions      enable row level security;
alter table public.daily_reward_claims  enable row level security;
alter table public.referral_rewards     enable row level security;
alter table public.reward_ledger        enable row level security;
alter table public.reward_audit_logs    enable row level security;
alter table public.abuse_events         enable row level security;
-- No policies are created, so anon and authenticated see nothing. The server's secret key bypasses RLS.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.rewards_cfg() to service_role;
grant execute on function public.rewards_assert_active(uuid) to service_role;
grant execute on function public.rewards_ensure_player(uuid, text) to service_role;
grant execute on function public.rewards_register_referral(uuid, uuid) to service_role;
grant execute on function public.rewards_settle_referral(uuid, boolean) to service_role;
grant execute on function public.rewards_start_mining(uuid, text) to service_role;
grant execute on function public.rewards_claim_mining(uuid, text, boolean) to service_role;
grant execute on function public.rewards_claim_daily(uuid, text) to service_role;
