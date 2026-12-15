# Live support: setup and status

## What it is
- A free, rule-based helper (`support-bot.js`) over a fixed knowledge base. It is NOT generative AI and calls no paid service.
- Users can always tap TALK TO A HUMAN. The handover creates a ticket in `support_conversations`.
- Administrators use `/admin/support` (the page is served by the app).
- Updates appear in about 5 seconds (polling). Supabase Realtime tables are added in `06_support.sql`,
  but the browser does not subscribe to them yet.
- No email notifications. Administrators must watch the dashboard.

## First-time administrator setup
1. Sign up in the app with your own email and confirm the email.
2. In the Supabase SQL Editor, edit `07_support_bootstrap.sql` and replace `REPLACE_WITH_YOUR_EMAIL`, then run it.
   It creates one SUPER_ADMIN and does nothing if one already exists.
3. Sign in to the app, then open `/admin/support`.
4. A super admin can add others on that page with the "Grant role" form. Nobody can grant themselves a role.

## Security
- Admin actions are database functions that check the role themselves. The frontend never supplies a role.
- Internal notes are never returned to users (RLS).
- Users cannot read other users' conversations, and ordinary users get 403 on admin routes.
- Messages are limited to 1000 characters; the rate limit is 20 messages per minute per user.
- Text is inserted with `textContent` only, so user input is never executed as HTML.

## Test status
- Local project test suite (2026-12-14): 121 tests pass (`npm test`).
- Database RLS tests as real users (inside rolled-back transactions) covered user isolation, admin reply, note hiding, forged-role rejection, input limits and anonymous denial. They were run for the support tables earlier; the attachment migration's RLS checks are listed under Attachments.
- Attachment tests replace Supabase HTTP calls with a fake response; they do not prove live Storage API behavior or database trigger execution.
- The earlier handover reports RLS tests as real users inside rolled-back transactions. Those tests were not rerun as part of this attachment audit.
- NOT run: browser tests, live end-to-end chat through the running server, realtime delivery, applying SQL to a staging database, browser end-to-end upload/admin access/deletion, live Storage API validation, or malware scanning.

## Attachments

- Users can attach a PNG, JPEG, or PDF of up to 2 MB to their open conversation. The server checks file signatures and bounded JPEG/PNG segment structure, and strips common EXIF, XMP, IPTC, and text metadata from JPEG/PNG photos. This is not full image decoding or malware detection. PDF metadata is not rewritten.
- Files are stored in a private bucket. Users cannot read them back. Administrators open them through a signed link that expires after 5 minutes. Each view is recorded in the security log.
- When an administrator marks a ticket resolved, its files are scheduled for deletion 7 days later. Reopening the ticket cancels the schedule.
- A user can request early deletion of their own attachment from the chat. The request is marked in the chat and the delete job should remove the file within 15 minutes while the app server is running. Each user may keep up to 20 active attachments across their account; uploads are also limited to 5 per 10 minutes per server process. The purge job runs every 15 minutes and removes files whose deletion time has passed. Run a single application instance until a cross-instance purge claim/lock is implemented, so multiple instances do not attempt the same cleanup simultaneously.
- Uploads, views, deletion requests, and completed deletions are recorded in `account_security_events` as `attachment_uploaded`, `attachment_viewed`, `attachment_delete_requested`, and `attachment_deleted`.
- Limits to know about: attachments are not scanned for malware. PDF metadata is not stripped. The 15-minute purge depends on the application server running. Storage objects deleted as a side effect of account or conversation deletion are queued for server-side cleanup. Have counsel confirm the privacy policy wording before launch.
