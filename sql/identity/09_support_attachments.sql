-- =====================================================================
-- PROJECT A (identity/support): private support attachments
-- Run after sql/identity/08_identity_storage.sql. Idempotent.
--  - Private bucket "support-attachments": no public URLs, 2 MB cap, PNG/JPEG/PDF only.
--  - Metadata table: admins read it. Users never query it directly; the server
--    checks ownership and returns only what each user may see.
--  - Deletion is scheduled by the server (delete_after) and carried out by a purge job.
--  - Adds attachment events to the security log.
-- =====================================================================

-- 1. Bucket: private, size and type limits enforced by storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('support-attachments', 'support-attachments', false, 2097152,
        array['image/png', 'image/jpeg', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = 2097152,
      allowed_mime_types = array['image/png', 'image/jpeg', 'application/pdf'];

-- 2. Metadata table.
create table if not exists public.support_attachments (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  uploader_id     uuid not null references public.profiles(id) on delete cascade,
  storage_path    text not null,
  file_name       text not null check (char_length(file_name) between 1 and 120),
  mime_type       text not null check (mime_type in ('image/png', 'image/jpeg', 'application/pdf')),
  size_bytes      integer not null check (size_bytes between 1 and 2097152),
  status          text not null default 'active' check (status in ('active', 'deleted')),
  delete_after    timestamptz,
  delete_requested_by_user boolean not null default false,
  deleted_at      timestamptz,
  created_at      timestamptz not null default now()
);

alter table public.support_attachments
  add column if not exists delete_requested_by_user boolean not null default false;

create index if not exists support_attachments_conversation_idx on public.support_attachments (conversation_id);
create index if not exists support_attachments_uploader_idx on public.support_attachments (uploader_id);
create index if not exists support_attachments_uploader_created_idx on public.support_attachments (uploader_id, created_at desc);
create index if not exists support_attachments_due_idx on public.support_attachments (delete_after)
  where status = 'active' and delete_after is not null;

-- Prevent an upload racing with ticket resolution. The row lock serializes the
-- attachment insert with the support_conversations status update.
create or replace function public.support_attachments_guard_open_conversation()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  conversation_status text;
  active_count integer;
begin
  -- Serialize uploads for this account so concurrent app instances cannot
  -- exceed the active-attachment cap. Lock profile before conversation.
  perform 1 from public.profiles where id = new.uploader_id for update;
  if not found then raise exception 'Support account not found'; end if;

  select status into conversation_status
    from public.support_conversations
   where id = new.conversation_id and user_id = new.uploader_id
   for update;
  if not found then raise exception 'Support conversation not found for this account'; end if;
  if conversation_status = 'resolved' then
    raise exception 'Cannot attach a file to a resolved conversation';
  end if;

  select count(*) into active_count
    from public.support_attachments
   where uploader_id = new.uploader_id and status = 'active';
  if active_count >= 20 then
    raise exception 'You have reached your 20 active attachment limit';
  end if;
  return new;
end $$;

drop trigger if exists support_attachments_guard_open_conversation on public.support_attachments;
create trigger support_attachments_guard_open_conversation
  before insert on public.support_attachments
  for each row execute function public.support_attachments_guard_open_conversation();

-- Make retention part of the same DB transaction as the admin status RPC.
-- Reopening or otherwise moving out of resolved cancels the seven-day schedule.
create or replace function public.support_conversation_schedule_attachment_retention()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  update public.support_attachments
     set delete_after = case
       when delete_requested_by_user then delete_after
       when new.status = 'resolved' then coalesce(new.resolved_at, now()) + interval '7 days'
       else null
     end
   where conversation_id = new.id and status = 'active';
  return new;
end $$;

drop trigger if exists support_conversation_schedule_attachment_retention on public.support_conversations;
create trigger support_conversation_schedule_attachment_retention
  after update of status on public.support_conversations
  for each row when (old.status is distinct from new.status)
  execute function public.support_conversation_schedule_attachment_retention();

revoke all on function public.support_attachments_guard_open_conversation() from public, anon, authenticated;
revoke all on function public.support_conversation_schedule_attachment_retention() from public, anon, authenticated;

-- If metadata is removed by a profile/conversation cascade, keep the object path
-- in a queue so the server can still delete the Storage object (SQL cannot do so).
create table if not exists public.support_attachment_cleanup_queue (
  storage_path text primary key,
  uploader_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists support_attachment_cleanup_created_idx
  on public.support_attachment_cleanup_queue (created_at);
alter table public.support_attachment_cleanup_queue enable row level security;
revoke all on public.support_attachment_cleanup_queue from anon, authenticated;

create or replace function public.support_attachments_enqueue_storage_cleanup()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.support_attachment_cleanup_queue (storage_path, uploader_id)
  values (old.storage_path, old.uploader_id)
  on conflict (storage_path) do nothing;
  return old;
end $$;
drop trigger if exists support_attachments_enqueue_storage_cleanup on public.support_attachments;
create trigger support_attachments_enqueue_storage_cleanup
  before delete on public.support_attachments
  for each row execute function public.support_attachments_enqueue_storage_cleanup();
revoke all on function public.support_attachments_enqueue_storage_cleanup() from public, anon, authenticated;

alter table public.support_attachments enable row level security;

drop policy if exists "admin reads attachments" on public.support_attachments;
create policy "admin reads attachments" on public.support_attachments
  for select to authenticated using ((select public.is_support_admin()));

revoke all on public.support_attachments from anon, authenticated;
grant select on public.support_attachments to authenticated;

-- 3. Storage: browser roles must never access this bucket, even if a broad
--    permissive storage.objects policy is added later for another bucket.
--    A restrictive policy is ANDed with permissive policies for these roles.
drop policy if exists "deny browser access to support attachment objects" on storage.objects;
create policy "deny browser access to support attachment objects"
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'support-attachments')
  with check (bucket_id <> 'support-attachments');
-- The server writes, signs and deletes using the server-only secret key.

-- 4. Security log: add the attachment events.
alter table public.account_security_events drop constraint if exists account_security_events_event_check;
alter table public.account_security_events add constraint account_security_events_event_check check (event in (
  'registered','email_verified','login','logout','refresh','password_reset',
  'settings_changed','mfa_enrolled','mfa_removed',
  'attachment_uploaded','attachment_viewed','attachment_delete_requested','attachment_deleted'));
