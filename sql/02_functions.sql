-- 02_functions.sql — mining, daily reward and referral logic.
-- Every function runs as its owner and checks auth.uid() itself.
-- advisory locks stop two taps (or two devices) from double-paying.

create or replace function public.cfg()
returns public.reward_config
language sql stable security definer set search_path = public
as $$ select * from public.reward_config where id = 1 $$;

-- Pay the referrer once the referee has verified email and mined enough.
create or replace function public.settle_referral(p_referee uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c public.reward_config;
  r public.referrals;
  mined numeric;
  verified boolean;
begin
  select * into r from public.referrals
   where referred_user_id = p_referee and status = 'pending' for update;
  if not found then return; end if;

  select (email_confirmed_at is not null) into verified from auth.users where id = p_referee;
  if not coalesce(verified, false) then return; end if;

  select coalesce(sum(amount), 0) into mined
    from public.wallet_transactions
   where user_id = p_referee and kind = 'mining';

  c := public.cfg();
  if mined < c.referral_min_pxs then return; end if;

  update public.referrals
     set status = 'rewarded', rewarded_at = now(), reward_amount = c.referral_bonus
   where id = r.id;
  update public.wallets
     set available_balance = available_balance + c.referral_bonus, updated_at = now()
   where user_id = r.referrer_id;
  insert into public.wallet_transactions (user_id, kind, amount, note)
  values (r.referrer_id, 'referral', c.referral_bonus, 'Referral reward');
end $$;

create or replace function public.start_mining()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c public.reward_config;
  s public.mining_sessions;
begin
  if uid is null then raise exception 'Please log in' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtext('mine:' || uid::text));
  if not exists (select 1 from public.profiles where id = uid) then
    raise exception 'Your PXS profile is still being created. Please try again.';
  end if;
  if exists (select 1 from public.mining_sessions where user_id = uid and status = 'active') then
    raise exception 'Mining is already running';
  end if;
  c := public.cfg();
  begin
    insert into public.mining_sessions (user_id, status, started_at, ends_at)
    values (uid, 'active', now(), now() + make_interval(hours => c.max_hours))
    returning * into s;
  exception when unique_violation then
    raise exception 'Mining is already running';
  end;
  return json_build_object('id', s.id, 'started_at', s.started_at, 'ends_at', s.ends_at);
end $$;

create or replace function public.claim_mining()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c public.reward_config;
  s public.mining_sessions;
  hours numeric;
  amt numeric(18,4);
  end_at timestamptz;
begin
  if uid is null then raise exception 'Please log in' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtext('mine:' || uid::text));
  select * into s from public.mining_sessions
   where user_id = uid and status = 'active' for update;
  if not found then raise exception 'No active mining session'; end if;

  c := public.cfg();
  end_at := least(now(), s.ends_at);
  hours := least(extract(epoch from (end_at - s.started_at)) / 3600.0, c.max_hours);
  amt := round(greatest(hours, 0) * c.rate_per_hour, 4);

  update public.mining_sessions
     set status = 'claimed', claimed_at = now(), amount = amt
   where id = s.id;

  if amt > 0 then
    update public.wallets
       set available_balance = available_balance + amt, updated_at = now()
     where user_id = uid;
    insert into public.wallet_transactions (user_id, kind, amount, note)
    values (uid, 'mining', amt, 'Mining session');
    perform public.settle_referral(uid);
  end if;

  return json_build_object('amount', amt);
end $$;

create or replace function public.claim_daily_reward()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c public.reward_config;
  last_at timestamptz;
  hours_left int;
begin
  if uid is null then raise exception 'Please log in' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtext('daily:' || uid::text));
  c := public.cfg();

  select claimed_at into last_at from public.daily_reward_claims
   where user_id = uid order by claimed_at desc limit 1;
  if last_at is not null and now() < last_at + interval '24 hours' then
    hours_left := ceil(extract(epoch from (last_at + interval '24 hours' - now())) / 3600)::int;
    raise exception 'Next bonus in % hours', hours_left;
  end if;

  insert into public.daily_reward_claims (user_id, amount) values (uid, c.daily_bonus);
  update public.wallets
     set available_balance = available_balance + c.daily_bonus, updated_at = now()
   where user_id = uid;
  insert into public.wallet_transactions (user_id, kind, amount, note)
  values (uid, 'daily', c.daily_bonus, 'Daily reward');
  return json_build_object('amount', c.daily_bonus);
end $$;
