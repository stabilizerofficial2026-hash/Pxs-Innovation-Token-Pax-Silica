-- PROJECT B (rewards). Apply to ltljcxsyfhrychoxyugo.
-- player_id is the Project A user id. It is a plain uuid here: there is no cross-project foreign key.
-- This project has no authentication. Only the server, using the secret key, can reach it.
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

create table if not exists public.player_accounts (
  player_id  uuid primary key,
  username   text not null check (username ~ '^[a-z0-9_]{3,20}$'),
  status     text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

create table if not exists public.wallets (
  player_id         uuid primary key references public.player_accounts(player_id) on delete cascade,
  available_balance numeric(18,4) not null default 0 check (available_balance >= 0),
  pending_balance   numeric(18,4) not null default 0 check (pending_balance >= 0),
  updated_at        timestamptz not null default now()
);

create table if not exists public.mining_sessions (
  id              uuid primary key default gen_random_uuid(),
  player_id       uuid not null references public.player_accounts(player_id) on delete cascade,
  status          text not null default 'active' check (status in ('active', 'claimed')),
  started_at      timestamptz not null default now(),
  ends_at         timestamptz not null,
  claimed_at      timestamptz,
  amount          numeric(18,4) not null default 0 check (amount >= 0),
  idempotency_key text not null unique,
  check (ends_at > started_at)
);
create unique index if not exists one_active_session_per_player on public.mining_sessions (player_id) where status = 'active';
create index if not exists mining_sessions_player_idx on public.mining_sessions (player_id, started_at desc);

create table if not exists public.daily_reward_claims (
  id              uuid primary key default gen_random_uuid(),
  player_id       uuid not null references public.player_accounts(player_id) on delete cascade,
  claimed_at      timestamptz not null default now(),
  amount          numeric(18,4) not null check (amount >= 0),
  idempotency_key text not null unique
);
create index if not exists daily_claims_player_idx on public.daily_reward_claims (player_id, claimed_at desc);

create table if not exists public.referral_rewards (
  id          uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.player_accounts(player_id) on delete cascade,
  referred_id uuid not null unique references public.player_accounts(player_id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'rewarded', 'void')),
  amount      numeric(18,4) not null default 0 check (amount >= 0),
  created_at  timestamptz not null default now(),
  rewarded_at timestamptz,
  check (referrer_id <> referred_id)
);
create index if not exists referral_rewards_referrer_idx on public.referral_rewards (referrer_id);

-- Append-only ledger. The idempotency key makes every credit happen at most once.
create table if not exists public.reward_ledger (
  id              uuid primary key default gen_random_uuid(),
  player_id       uuid not null references public.player_accounts(player_id) on delete cascade,
  kind            text not null check (kind in ('mining', 'daily', 'referral', 'adjustment')),
  amount          numeric(18,4) not null check (amount > 0),
  idempotency_key text not null unique,
  note            text,
  created_at      timestamptz not null default now()
);
create index if not exists reward_ledger_player_idx on public.reward_ledger (player_id, created_at desc);

create table if not exists public.reward_audit_logs (
  id         uuid primary key default gen_random_uuid(),
  actor      text not null,
  action     text not null,
  player_id  uuid,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists reward_audit_created_idx on public.reward_audit_logs (created_at desc);

create table if not exists public.abuse_events (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid,
  kind       text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists abuse_events_player_idx on public.abuse_events (player_id, created_at desc);
