# Historical planning note — dual-Supabase architecture

This document records the original proposal and pre-implementation assumptions. It is **not** the current deployment guide. The implementation and migration handover are documented in `DUAL_SUPABASE_MIGRATION.md`; the current SQL instructions are in `../README.md` and `../sql/00_README.md`.

Some statements in this original plan (for example, “Project B does not exist yet” and “the split is planned”) became stale after the later migration work. Do not use this document to decide what to run against a live project.

The intended separation remains:

- Project A: identity, user profiles, Auth, support and admin roles.
- Project B: mining, daily rewards, referrals, reward ledger and reward audit.
- The browser signs in only through A. The backend derives the canonical player UUID from A's verified user token and uses server-only privileges for B.

Any live state, project references, migration status or applied database changes must be checked directly before making further changes.
