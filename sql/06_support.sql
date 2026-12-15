-- 06_support.sql — live support: conversations, messages, admin roles, audit log.
-- Roles are stored only in support_admin_roles. The frontend never supplies a role.
-- Every admin action is a SECURITY DEFINER function that checks the caller's role itself.

create table if not exists public.support_admin_roles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null check (role in ('SUPER_ADMIN', 'SUPPORT_AGENT')),
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.support_conversations (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  status       text not null default 'bot' check (status in ('bot', 'waiting', 'assigned', 'resolved')),
  priority     text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  assigned_to  uuid references auth.users(id) on delete set null,
  user_unread  int  not null default 0 check (user_unread >= 0),
  admin_unread int  not null default 0 check (admin_unread >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  resolved_at  timestamptz
);
create unique index if not exists one_open_support_conversation
  on public.support_conversations (user_id) where status <> 'resolved';
create index if not exists support_conv_queue_idx
  on public.support_conversations (status, priority, updated_at desc);
create index if not exists support_conv_user_idx
  on public.support_conversations (user_id, created_at desc);

create or replace function public.touch_support_conversation()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists touch_support_conversation on public.support_conversations;
create trigger touch_support_conversation
  before update on public.support_conversations
  for each row execute function public.touch_support_conversation();

create table if not exists public.support_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  sender          text not null check (sender in ('user', 'bot', 'admin', 'note')),
  kind            text not null default 'text' check (kind in ('text', 'answer', 'unknown', 'handover', 'system')),
  author_id       uuid references auth.users(id) on delete set null,
  body            text not null check (char_length(body) between 1 and 2000),
  created_at      timestamptz not null default now()
);
create index if not exists support_messages_conv_idx
  on public.support_messages (conversation_id, created_at);

create table if not exists public.support_audit_logs (
  id              uuid primary key default gen_random_uuid(),
  actor_id        uuid references auth.users(id) on delete set null,
  action          text not null,
  conversation_id uuid references public.support_conversations(id) on delete set null,
  detail          jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists support_audit_created_idx on public.support_audit_logs (created_at desc);

-- ---------- helpers ----------
create or replace function public.support_role()
returns text language sql stable security definer set search_path = public
as $$ select role from public.support_admin_roles where user_id = auth.uid() $$;

create or replace function public.is_support_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.support_admin_roles where user_id = auth.uid()) $$;

-- ---------- row-level security ----------
alter table public.support_admin_roles   enable row level security;
alter table public.support_conversations enable row level security;
alter table public.support_messages      enable row level security;
alter table public.support_audit_logs    enable row level security;

drop policy if exists "own role" on public.support_admin_roles;
create policy "own role" on public.support_admin_roles
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own conversations" on public.support_conversations;
create policy "own conversations" on public.support_conversations
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "admin reads conversations" on public.support_conversations;
create policy "admin reads conversations" on public.support_conversations
  for select to authenticated using (public.is_support_admin());

drop policy if exists "own messages" on public.support_messages;
create policy "own messages" on public.support_messages
  for select to authenticated using (
    sender <> 'note' and exists (
      select 1 from public.support_conversations c
       where c.id = conversation_id and c.user_id = auth.uid()));
drop policy if exists "admin reads messages" on public.support_messages;
create policy "admin reads messages" on public.support_messages
  for select to authenticated using (public.is_support_admin());

drop policy if exists "super admin reads audit" on public.support_audit_logs;
create policy "super admin reads audit" on public.support_audit_logs
  for select to authenticated using (public.support_role() = 'SUPER_ADMIN');

drop policy if exists "support admin reads profiles" on public.profiles;
create policy "support admin reads profiles" on public.profiles
  for select to authenticated using (public.is_support_admin());

-- ---------- user actions ----------
create or replace function public.support_send_user_message(p_body text)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := btrim(regexp_replace(coalesce(p_body, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  conv public.support_conversations;
begin
  if uid is null then raise exception 'Please log in' using errcode = '28000'; end if;
  if char_length(clean) = 0 then raise exception 'Type a message first'; end if;
  if char_length(clean) > 1000 then raise exception 'Message is too long (1000 characters maximum)'; end if;
  if not exists (select 1 from public.profiles where id = uid) then
    raise exception 'Your profile is still being created. Please try again.';
  end if;
  perform pg_advisory_xact_lock(hashtext('support:' || uid::text));
  select * into conv from public.support_conversations where user_id = uid and status <> 'resolved' limit 1;
  if not found then
    insert into public.support_conversations (user_id) values (uid) returning * into conv;
  end if;
  insert into public.support_messages (conversation_id, sender, kind, author_id, body)
  values (conv.id, 'user', 'text', uid, clean);
  update public.support_conversations set admin_unread = admin_unread + 1 where id = conv.id;
  return json_build_object('conversation_id', conv.id, 'status', conv.status);
end $$;

create or replace function public.support_request_human(p_conversation uuid)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  conv public.support_conversations;
begin
  if uid is null then raise exception 'Please log in' using errcode = '28000'; end if;
  select * into conv from public.support_conversations
   where id = p_conversation and user_id = uid for update;
  if not found then raise exception 'Conversation not found'; end if;
  if conv.status = 'resolved' then raise exception 'This conversation is closed. Send a new message to start again.'; end if;
  if conv.status = 'bot' then
    update public.support_conversations set status = 'waiting' where id = conv.id returning * into conv;
    insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
    values (uid, 'handover_requested', conv.id, '{}');
  end if;
  insert into public.support_messages (conversation_id, sender, kind, body)
  values (conv.id, 'bot', 'system',
          'Your request has been sent to the PXS support team. Status: ' ||
          case conv.status when 'waiting' then 'Waiting for an administrator' else 'Assigned' end || '. Your history is kept.');
  return json_build_object('conversation_id', conv.id, 'status', conv.status);
end $$;

create or replace function public.support_mark_read_user(p_conversation uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Please log in' using errcode = '28000'; end if;
  update public.support_conversations set user_unread = 0
   where id = p_conversation and user_id = auth.uid();
end $$;

-- ---------- administrator actions (every one checks the role and writes an audit row) ----------
create or replace function public.support_admin_reply(p_conversation uuid, p_body text)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := btrim(regexp_replace(coalesce(p_body, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  conv public.support_conversations;
begin
  if not public.is_support_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if char_length(clean) = 0 or char_length(clean) > 2000 then raise exception 'Reply must be 1 to 2000 characters'; end if;
  select * into conv from public.support_conversations where id = p_conversation for update;
  if not found then raise exception 'Conversation not found'; end if;
  if conv.status = 'resolved' then raise exception 'Reopen this ticket before replying'; end if;
  insert into public.support_messages (conversation_id, sender, kind, author_id, body)
  values (conv.id, 'admin', 'text', uid, clean);
  update public.support_conversations
     set user_unread = user_unread + 1,
         status = case when status = 'waiting' then 'assigned' else status end,
         assigned_to = coalesce(assigned_to, uid)
   where id = conv.id;
  insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
  values (uid, 'admin_reply', conv.id, json_build_object('length', char_length(clean))::jsonb);
  return json_build_object('conversation_id', conv.id);
end $$;

create or replace function public.support_admin_note(p_conversation uuid, p_body text)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  clean text := btrim(regexp_replace(coalesce(p_body, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
begin
  if not public.is_support_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if char_length(clean) = 0 or char_length(clean) > 2000 then raise exception 'Note must be 1 to 2000 characters'; end if;
  if not exists (select 1 from public.support_conversations where id = p_conversation) then
    raise exception 'Conversation not found';
  end if;
  insert into public.support_messages (conversation_id, sender, kind, author_id, body)
  values (p_conversation, 'note', 'text', uid, clean);
  insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
  values (uid, 'internal_note', p_conversation, '{}');
  return json_build_object('conversation_id', p_conversation);
end $$;

create or replace function public.support_admin_assign(p_conversation uuid, p_agent uuid)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  caller_role text := public.support_role();
  conv public.support_conversations;
begin
  if caller_role is null then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if p_agent <> uid and caller_role <> 'SUPER_ADMIN' then
    raise exception 'Only a SUPER_ADMIN can assign tickets to someone else';
  end if;
  if not exists (select 1 from public.support_admin_roles where user_id = p_agent) then
    raise exception 'That account is not a support agent';
  end if;
  update public.support_conversations
     set assigned_to = p_agent,
         status = case when status = 'waiting' then 'assigned' else status end
   where id = p_conversation returning * into conv;
  if not found then raise exception 'Conversation not found'; end if;
  insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
  values (uid, 'assigned', p_conversation, json_build_object('agent', p_agent)::jsonb);
  return json_build_object('status', conv.status);
end $$;

create or replace function public.support_admin_set_priority(p_conversation uuid, p_priority text)
returns json language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if not public.is_support_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if p_priority not in ('low', 'normal', 'high', 'urgent') then raise exception 'Invalid priority'; end if;
  update public.support_conversations set priority = p_priority where id = p_conversation;
  if not found then raise exception 'Conversation not found'; end if;
  insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
  values (uid, 'priority_changed', p_conversation, json_build_object('priority', p_priority)::jsonb);
  return json_build_object('priority', p_priority);
end $$;

create or replace function public.support_admin_set_status(p_conversation uuid, p_status text)
returns json language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); conv public.support_conversations;
begin
  if not public.is_support_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if p_status not in ('waiting', 'assigned', 'resolved') then raise exception 'Invalid status'; end if;
  update public.support_conversations
     set status = p_status,
         resolved_at = case when p_status = 'resolved' then now() else null end
   where id = p_conversation returning * into conv;
  if not found then raise exception 'Conversation not found'; end if;
  insert into public.support_audit_logs (actor_id, action, conversation_id, detail)
  values (uid, case when p_status = 'resolved' then 'resolved' when p_status = 'waiting' then 'reopened' else 'status_changed' end,
          p_conversation, json_build_object('status', p_status)::jsonb);
  return json_build_object('status', conv.status);
end $$;

create or replace function public.support_admin_mark_read(p_conversation uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_support_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  update public.support_conversations set admin_unread = 0 where id = p_conversation;
end $$;

-- Only a SUPER_ADMIN can add or remove administrators. Nobody can grant themselves a role through the app.
create or replace function public.support_admin_grant(p_email text, p_role text)
returns json language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); target uuid;
begin
  if public.support_role() is distinct from 'SUPER_ADMIN' then raise exception 'SUPER_ADMIN access required' using errcode = '42501'; end if;
  if p_role not in ('SUPER_ADMIN', 'SUPPORT_AGENT') then raise exception 'Invalid role'; end if;
  select id into target from auth.users where lower(email) = lower(btrim(p_email)) and email_confirmed_at is not null;
  if target is null then raise exception 'No confirmed account with that email'; end if;
  insert into public.support_admin_roles (user_id, role, granted_by)
  values (target, p_role, uid)
  on conflict (user_id) do update set role = excluded.role, granted_by = excluded.granted_by;
  insert into public.support_audit_logs (actor_id, action, detail)
  values (uid, 'role_granted', json_build_object('user_id', target, 'role', p_role)::jsonb);
  return json_build_object('user_id', target, 'role', p_role);
end $$;

create or replace function public.support_admin_revoke(p_email text)
returns json language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); target uuid; supers int;
begin
  if public.support_role() is distinct from 'SUPER_ADMIN' then raise exception 'SUPER_ADMIN access required' using errcode = '42501'; end if;
  select id into target from auth.users where lower(email) = lower(btrim(p_email));
  if target is null then raise exception 'No account with that email'; end if;
  select count(*) into supers from public.support_admin_roles where role = 'SUPER_ADMIN';
  if exists (select 1 from public.support_admin_roles where user_id = target and role = 'SUPER_ADMIN') and supers <= 1 then
    raise exception 'Cannot remove the last SUPER_ADMIN';
  end if;
  delete from public.support_admin_roles where user_id = target;
  insert into public.support_audit_logs (actor_id, action, detail)
  values (uid, 'role_revoked', json_build_object('user_id', target)::jsonb);
  return json_build_object('user_id', target);
end $$;

-- ---------- privileges ----------
revoke all on all tables in schema public from anon;
revoke all on public.support_admin_roles, public.support_conversations,
              public.support_messages, public.support_audit_logs from authenticated;
grant select on public.support_admin_roles, public.support_conversations,
                public.support_messages, public.support_audit_logs to authenticated;

revoke all on function public.support_role() from public, anon;
revoke all on function public.is_support_admin() from public, anon;
grant execute on function public.support_role() to authenticated;
grant execute on function public.is_support_admin() to authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'support_send_user_message(text)', 'support_request_human(uuid)', 'support_mark_read_user(uuid)',
    'support_admin_reply(uuid,text)', 'support_admin_note(uuid,text)', 'support_admin_assign(uuid,uuid)',
    'support_admin_set_priority(uuid,text)', 'support_admin_set_status(uuid,text)',
    'support_admin_mark_read(uuid)', 'support_admin_grant(text,text)', 'support_admin_revoke(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- realtime (free, built into Supabase) ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'support_messages') then
    alter publication supabase_realtime add table public.support_messages;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'support_conversations') then
    alter publication supabase_realtime add table public.support_conversations;
  end if;
end $$;
