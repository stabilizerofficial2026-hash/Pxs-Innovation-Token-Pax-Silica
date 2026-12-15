-- =====================================================================
-- PROJECT A (identity): storage completion
-- Run after sql/06_support.sql on Project A only. Idempotent.
-- Adds: user settings (profile flag, language, notifications),
--       account security events, and performance fixes flagged by the
--       Supabase advisor (initplan RLS, merged policies, FK indexes).
-- =====================================================================

-- ---------- 1. Account settings -------------------------------------
create table if not exists public.user_settings (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  -- Profile flag shown in the header. '' means "initial only".
  flag_code    text not null default '' check (flag_code in ('', 'PH','US','JP','ID','DE','FR','IT','IE','NG','AE')),
  locale       text not null default 'en' check (locale in ('en')),
  notify_rewards boolean not null default true,
  notify_support boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "own settings read"   on public.user_settings;
drop policy if exists "own settings insert" on public.user_settings;
drop policy if exists "own settings update" on public.user_settings;

drop policy if exists "own settings read" on public.user_settings;
create policy "own settings read" on public.user_settings
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own settings insert" on public.user_settings;
create policy "own settings insert" on public.user_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own settings update" on public.user_settings;
create policy "own settings update" on public.user_settings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Start from zero privileges for both browser roles, then grant only what the policies allow.
revoke all on public.user_settings from anon;
revoke all on public.user_settings from authenticated;
grant select, insert, update on public.user_settings to authenticated;

-- ---------- 2. Account security events -------------------------------
-- Written only by the server (service key). Users can read their own history.
create table if not exists public.account_security_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  event       text not null check (event in (
                'registered','email_verified','login','logout','refresh',
                'password_reset','settings_changed','mfa_enrolled','mfa_removed')),
  detail      jsonb not null default '{}'::jsonb check (pg_column_size(detail) <= 2048),
  created_at  timestamptz not null default now()
);

create index if not exists account_security_events_user_idx
  on public.account_security_events (user_id, created_at desc);

alter table public.account_security_events enable row level security;

drop policy if exists "own security events read" on public.account_security_events;
create policy "own security events read" on public.account_security_events
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.account_security_events from anon, authenticated;
grant select on public.account_security_events to authenticated;

-- ---------- 3. Advisor fixes: RLS initplan and merged policies --------
-- profiles: one SELECT policy covering owner and support admins.
drop policy if exists "own profile" on public.profiles;
drop policy if exists "support admin reads profiles" on public.profiles;
drop policy if exists "profile read own or support admin" on public.profiles;
create policy "profile read own or support admin" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_support_admin()));

-- support_admin_roles
drop policy if exists "own role" on public.support_admin_roles;
create policy "own role" on public.support_admin_roles
  for select to authenticated using (user_id = (select auth.uid()));

-- support_conversations: one SELECT policy
drop policy if exists "own conversations" on public.support_conversations;
drop policy if exists "admin reads conversations" on public.support_conversations;
drop policy if exists "conversation read own or support admin" on public.support_conversations;
create policy "conversation read own or support admin" on public.support_conversations
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_support_admin()));

-- support_messages: one SELECT policy (internal notes stay hidden from users)
drop policy if exists "own messages" on public.support_messages;
drop policy if exists "admin reads messages" on public.support_messages;
drop policy if exists "message read own or support admin" on public.support_messages;
create policy "message read own or support admin" on public.support_messages
  for select to authenticated
  using (
    (sender <> 'note' and exists (
       select 1 from public.support_conversations c
        where c.id = conversation_id and c.user_id = (select auth.uid())))
    or (select public.is_support_admin())
  );

-- support_audit_logs
drop policy if exists "super admin reads audit" on public.support_audit_logs;
create policy "super admin reads audit" on public.support_audit_logs
  for select to authenticated using ((select public.support_role()) = 'SUPER_ADMIN');

-- ---------- 4. Indexes on foreign keys flagged by the advisor --------
create index if not exists profiles_referred_by_idx          on public.profiles (referred_by);
create index if not exists support_admin_roles_granted_by_idx on public.support_admin_roles (granted_by);
create index if not exists support_audit_logs_actor_idx      on public.support_audit_logs (actor_id);
create index if not exists support_audit_logs_conversation_idx on public.support_audit_logs (conversation_id);
create index if not exists support_conversations_assigned_idx on public.support_conversations (assigned_to);
create index if not exists support_messages_author_idx       on public.support_messages (author_id);
