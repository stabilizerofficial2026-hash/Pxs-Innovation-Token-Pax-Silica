-- PROJECT B reward functions. Called only by the server (secret key). Each takes the player id the server verified.
-- Every reward write runs inside one transaction, under a per-player advisory lock.
-- Every credit is recorded once in reward_ledger under an idempotency key. A repeat call returns the original result.

create or replace function public.rewards_cfg()
returns public.reward_config
language sql stable security definer set search_path = public
as $$ select * from public.reward_config where id = 1 $$;

create or replace function public.rewards_assert_active(p_player uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.player_accounts where player_id = p_player) then
    raise exception 'Player account not found';
  end if;
  if exists (select 1 from public.player_accounts where player_id = p_player and status <> 'active') then
    raise exception 'Account is suspended';
  end if;
end $$;

create or replace function public.rewards_ensure_player(p_player_id uuid, p_username text)
returns void language plpgsql security definer set search_path = public
as $$
declare uname text := lower(coalesce(p_username, ''));
begin
  if p_player_id is null then raise exception 'player id required'; end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then raise exception 'invalid username'; end if;
  insert into public.player_accounts (player_id, username) values (p_player_id, uname)
  on conflict (player_id) do nothing;
  insert into public.wallets (player_id) values (p_player_id)
  on conflict (player_id) do nothing;
end $$;

create or replace function public.rewards_register_referral(p_referrer uuid, p_referred uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_referrer is null or p_referred is null or p_referrer = p_referred then
    raise exception 'invalid referral';
  end if;
  perform pg_advisory_xact_lock(hashtext('referral:' || p_referred::text));
  insert into public.referral_rewards (referrer_id, referred_id) values (p_referrer, p_referred)
  on conflict (referred_id) do nothing;
end $$;

-- Pay the referrer once: the referee must be verified (checked by the server in Project A),
-- must have mined at least referral_min_pxs, and the referral must still be pending.
create or replace function public.rewards_settle_referral(p_referee uuid, p_verified boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare
  c public.reward_config;
  r public.referral_rewards;
  mined numeric;
begin
  if not coalesce(p_verified, false) then return; end if;
  select * into r from public.referral_rewards where referred_id = p_referee and status = 'pending' for update;
  if not found then return; end if;
  select coalesce(sum(amount), 0) into mined from public.reward_ledger where player_id = p_referee and kind = 'mining';
  c := public.rewards_cfg();
  if mined < c.referral_min_pxs then return; end if;
  update public.referral_rewards set status = 'rewarded', amount = c.referral_bonus, rewarded_at = now() where id = r.id;
  update public.wallets set available_balance = available_balance + c.referral_bonus, updated_at = now() where player_id = r.referrer_id;
  insert into public.reward_ledger (player_id, kind, amount, idempotency_key, note)
  values (r.referrer_id, 'referral', c.referral_bonus, 'referral:' || r.id::text, 'Referral reward');
  insert into public.reward_audit_logs (actor, action, player_id, detail)
  values ('server', 'referral_rewarded', r.referrer_id, json_build_object('referral', r.id, 'amount', c.referral_bonus)::jsonb);
end $$;

create or replace function public.rewards_start_mining(p_player_id uuid, p_idem text)
returns json language plpgsql security definer set search_path = public
as $$
declare c public.reward_config; s public.mining_sessions;
begin
  perform pg_advisory_xact_lock(hashtext('mine:' || p_player_id::text));
  perform public.rewards_assert_active(p_player_id);
  select * into s from public.mining_sessions where idempotency_key = p_idem and player_id = p_player_id;
  if found then
    return json_build_object('id', s.id, 'started_at', s.started_at, 'ends_at', s.ends_at, 'replayed', true);
  end if;
  if exists (select 1 from public.mining_sessions where player_id = p_player_id and status = 'active') then
    raise exception 'Mining is already running';
  end if;
  c := public.rewards_cfg();
  insert into public.mining_sessions (player_id, status, started_at, ends_at, idempotency_key)
  values (p_player_id, 'active', now(), now() + make_interval(hours => c.max_hours), p_idem)
  returning * into s;
  insert into public.reward_audit_logs (actor, action, player_id, detail)
  values ('server', 'mining_started', p_player_id, json_build_object('session', s.id)::jsonb);
  return json_build_object('id', s.id, 'started_at', s.started_at, 'ends_at', s.ends_at);
end $$;

create or replace function public.rewards_claim_mining(p_player_id uuid, p_idem text, p_verified boolean)
returns json language plpgsql security definer set search_path = public
as $$
declare
  c public.reward_config;
  s public.mining_sessions;
  amt numeric(18,4);
  hours numeric;
begin
  perform pg_advisory_xact_lock(hashtext('mine:' || p_player_id::text));
  perform public.rewards_assert_active(p_player_id);
  select amount into amt from public.reward_ledger where idempotency_key = p_idem and player_id = p_player_id;
  if found then return json_build_object('amount', amt, 'replayed', true); end if;

  select * into s from public.mining_sessions where player_id = p_player_id and status = 'active' for update;
  if not found then raise exception 'No active mining session'; end if;
  c := public.rewards_cfg();
  hours := least(extract(epoch from (least(now(), s.ends_at) - s.started_at)) / 3600.0, c.max_hours);
  amt := round(greatest(hours, 0) * c.rate_per_hour, 4);

  update public.mining_sessions set status = 'claimed', claimed_at = now(), amount = amt where id = s.id;
  if amt > 0 then
    insert into public.reward_ledger (player_id, kind, amount, idempotency_key, note)
    values (p_player_id, 'mining', amt, p_idem, 'Mining session');
    update public.wallets set available_balance = available_balance + amt, updated_at = now() where player_id = p_player_id;
    perform public.rewards_settle_referral(p_player_id, p_verified);
  end if;
  insert into public.reward_audit_logs (actor, action, player_id, detail)
  values ('server', 'mining_claimed', p_player_id, json_build_object('session', s.id, 'amount', amt)::jsonb);
  return json_build_object('amount', amt);
end $$;

create or replace function public.rewards_claim_daily(p_player_id uuid, p_idem text)
returns json language plpgsql security definer set search_path = public
as $$
declare
  c public.reward_config;
  amt numeric(18,4);
  last_at timestamptz;
  hours_left int;
begin
  perform pg_advisory_xact_lock(hashtext('daily:' || p_player_id::text));
  perform public.rewards_assert_active(p_player_id);
  select amount into amt from public.reward_ledger where idempotency_key = p_idem and player_id = p_player_id;
  if found then return json_build_object('amount', amt, 'replayed', true); end if;

  c := public.rewards_cfg();
  select claimed_at into last_at from public.daily_reward_claims where player_id = p_player_id order by claimed_at desc limit 1;
  if last_at is not null and now() < last_at + interval '24 hours' then
    hours_left := ceil(extract(epoch from (last_at + interval '24 hours' - now())) / 3600)::int;
    raise exception 'Next bonus in % hours', hours_left;
  end if;
  amt := c.daily_bonus;
  insert into public.daily_reward_claims (player_id, claimed_at, amount, idempotency_key)
  values (p_player_id, now(), amt, p_idem);
  insert into public.reward_ledger (player_id, kind, amount, idempotency_key, note)
  values (p_player_id, 'daily', amt, p_idem, 'Daily reward');
  update public.wallets set available_balance = available_balance + amt, updated_at = now() where player_id = p_player_id;
  insert into public.reward_audit_logs (actor, action, player_id, detail)
  values ('server', 'daily_claimed', p_player_id, json_build_object('amount', amt)::jsonb);
  return json_build_object('amount', amt);
end $$;
