-- 01_tables.sql — core tables for PXS Coin pre-launch rewards
create extension if not exists pgcrypto;

-- Reward settings (single row). Mirrors config.js.
create table if not exists public.reward_config (
  id               int primary key default 1 check (id = 1),
  rate_per_hour    numeric(12,4) not null default 2,
  max_hours        int           not null default 24 check (max_hours between 1 and 168),
  daily_bonus      numeric(12,4) not null default 10,
  referral_bonus   numeric(12,4) not null default 25,
  referral_min_pxs numeric(12,4) not null default 2,
  launch_date      date          not null default '2027-03-27',
  updated_at       timestamptz   not null default now()
);
insert into public.reward_config (id) values (1) on conflict (id) do nothing;

-- One profile per auth user.
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  username      text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  referral_code text not null unique,
  referred_by   uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint no_self_referral check (referred_by is null or referred_by <> id)
);

-- Reward balances. Always >= 0.
create table if not exists public.wallets (
  user_id           uuid primary key references public.profiles(id) on delete cascade,
  available_balance numeric(18,4) not null default 0 check (available_balance >= 0),
  pending_balance   numeric(18,4) not null default 0 check (pending_balance >= 0),
  updated_at        timestamptz not null default now()
);

-- Mining sessions. At most one active session per user.
create table if not exists public.mining_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  status     text not null default 'active' check (status in ('active', 'claimed')),
  started_at timestamptz not null default now(),
  ends_at    timestamptz not null,
  claimed_at timestamptz,
  amount     numeric(18,4) not null default 0 check (amount >= 0),
  check (ends_at > started_at)
);
create unique index if not exists one_active_session_per_user
  on public.mining_sessions (user_id) where status = 'active';
create index if not exists mining_sessions_user_idx
  on public.mining_sessions (user_id, started_at desc);

-- Daily reward claims.
create table if not exists public.daily_reward_claims (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  amount     numeric(18,4) not null check (amount >= 0)
);
create index if not exists daily_claims_user_idx
  on public.daily_reward_claims (user_id, claimed_at desc);

-- Referrals. A user can be referred only once.
create table if not exists public.referrals (
  id               uuid primary key default gen_random_uuid(),
  referrer_id      uuid not null references public.profiles(id) on delete cascade,
  referred_user_id uuid not null unique references public.profiles(id) on delete cascade,
  status           text not null default 'pending' check (status in ('pending', 'rewarded', 'void')),
  reward_amount    numeric(18,4) not null check (reward_amount >= 0),
  created_at       timestamptz not null default now(),
  rewarded_at      timestamptz,
  check (referrer_id <> referred_user_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_id);

-- Ledger: one row per credit. Feeds the Transactions screen.
create table if not exists public.wallet_transactions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('mining', 'daily', 'referral', 'adjustment')),
  amount     numeric(18,4) not null check (amount > 0),
  note       text,
  created_at timestamptz not null default now()
);
create index if not exists wallet_tx_user_idx on public.wallet_transactions (user_id, created_at desc);
