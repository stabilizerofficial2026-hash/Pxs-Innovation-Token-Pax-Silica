-- Apply to the PXS Rewards B project only.
-- Server-authoritative schema: no browser/client role receives direct table policies.
create extension if not exists pgcrypto;

create table if not exists public.mining_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active','paused','completed','rejected')),
  device_fingerprint_hash text,
  ip_risk_hash text,
  created_at timestamptz not null default now(),
  constraint mining_sessions_time_check check (ended_at is null or ended_at >= started_at)
);

create index if not exists mining_sessions_user_started_idx
  on public.mining_sessions(user_id, started_at desc);

create unique index if not exists mining_sessions_one_active_per_user_idx
  on public.mining_sessions(user_id) where status = 'active';

create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  session_id uuid references public.mining_sessions(id),
  reward_day date not null,
  amount numeric(38,18) not null check (amount > 0),
  asset_symbol text not null default 'PXS' check (asset_symbol = 'PXS'),
  status text not null default 'pending' check (status in ('pending','approved','paid','reversed','rejected')),
  idempotency_key text not null unique,
  payout_tx_hash text unique,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  paid_at timestamptz,
  constraint reward_ledger_paid_tx_check check (
    (status = 'paid' and payout_tx_hash is not null and paid_at is not null)
    or status <> 'paid'
  )
);

create index if not exists reward_ledger_user_day_idx
  on public.reward_ledger(user_id, reward_day desc);
create index if not exists reward_ledger_status_created_idx
  on public.reward_ledger(status, created_at);

alter table public.mining_sessions enable row level security;
alter table public.reward_ledger enable row level security;

-- Intentionally no anon/authenticated policies.
-- Access only through trusted server code using a secret key, with explicit authorization.
-- Do not enable payouts until a deployed Ethereum contract, signer custody policy,
-- daily batch idempotency, reconciliation, rate limits, and audit review are complete.

comment on table public.mining_sessions is
  'Server-only mining session records. No direct client access.';
comment on table public.reward_ledger is
  'Server-only append-oriented PXS reward ledger with unique daily idempotency key.';