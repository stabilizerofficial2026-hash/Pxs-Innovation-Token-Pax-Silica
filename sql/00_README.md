# PXS SQL guide — dual-Supabase architecture

**Do not run the legacy single-project files `01_tables.sql` through `05_checks.sql` as the current setup.** They describe the former single-project schema and create reward objects in the same project as identity. They are retained for history / controlled migration only.

## Project A — Identity and support

The handover notes report that Project A already contains Auth, profiles and support, and that unused reward tables/functions were removed. Inspect the actual live database before running SQL. Never rerun `sql/cleanup/01_remove_legacy_rewards_from_identity_project.sql` without a backup, a current object/row-count check and explicit approval.

- `06_support.sql`: support tables, RLS and role-checked support functions. Apply only if those objects are not already present.
- `08_identity_storage.sql` (in `sql/identity/`): account settings (`user_settings`, including the profile flag), the server-written `account_security_events` log, and performance fixes for RLS and foreign-key indexes. **Run after `06_support.sql`.** It depends on the support helper functions `is_support_admin()` and `support_role()` created there, so it fails if they are missing.
- `identity/09_support_attachments.sql`: private `support-attachments` bucket (PNG/JPEG/PDF, 2 MB), attachment metadata, admin-only read, and attachment security events. Run after `08_identity_storage.sql`. A restrictive Storage policy denies browser-role access to this bucket even if broader policies are added for other buckets. Database triggers reject uploads racing with ticket resolution and atomically schedule/cancel the seven-day retention period. The server handles uploads, signed links and deletion with its secret key. JPEG/PNG EXIF and common text metadata chunks are stripped; PDF metadata is not rewritten.
- `07_support_bootstrap.sql`: creates the initial SUPER_ADMIN for the email explicitly inserted in the script. Replace the placeholder with the owner's confirmed account email; do not leave a placeholder.

## Project B — Rewards

Apply to the separate rewards project in this exact order:

1. `rewards/01_rewards_schema.sql`
2. `rewards/02_rewards_functions.sql`
3. `rewards/03_rewards_security.sql`
4. `rewards/04_wallet_summary.sql`

The Project B database should not have public browser access. The Node backend calls it with its server-only secret key. Do not place that key in the frontend, PWA bundle, Git repository, SQL scripts or chat.

## Before production

- Test on staging first.
- Inspect every target database before applying a migration.
- Back up existing data and schema.
- Review migration output and verify function definitions, privileges, RLS, indexes and triggers after execution.
- Do not assume a SQL file was applied merely because it exists in this repository.
