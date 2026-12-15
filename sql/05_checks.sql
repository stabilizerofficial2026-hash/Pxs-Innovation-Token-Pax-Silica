-- 05_checks.sql — read-only checks. Nothing here changes data.
-- 1. Tables exist
select table_name from information_schema.tables
 where table_schema = 'public'
   and table_name in ('reward_config','profiles','wallets','mining_sessions',
                      'daily_reward_claims','referrals','wallet_transactions')
 order by table_name;   -- expect 7 rows

-- 2. Functions exist
select routine_name from information_schema.routines
 where routine_schema = 'public'
   and routine_name in ('cfg','settle_referral','start_mining','claim_mining',
                        'claim_daily_reward','handle_new_auth_user')
 order by routine_name; -- expect 6 rows

-- 3. Trigger exists on auth.users
select tgname from pg_trigger where tgname = 'on_auth_user_created'; -- expect 1 row

-- 4. Row-level security is on for every table
select relname, relrowsecurity from pg_class
 where relnamespace = 'public'::regnamespace
   and relname in ('reward_config','profiles','wallets','mining_sessions',
                   'daily_reward_claims','referrals','wallet_transactions')
 order by relname;      -- relrowsecurity should be true for all

-- 5. Reward settings match config.js
select rate_per_hour, max_hours, daily_bonus, referral_bonus, referral_min_pxs, launch_date
  from public.reward_config;  -- expect 2, 24, 10, 25, 2, 2027-03-27
