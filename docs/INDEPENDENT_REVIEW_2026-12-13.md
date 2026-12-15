# PXS independent code review and correction report

**Review date:** 13 December 2026  
**Source:** User-uploaded `Updated-Paxs-Token.zip`  
**Review scope:** Local source inspection, targeted fixes, automated Node.js tests, and static configuration review.

## Executive result

The uploaded project is a meaningful implementation of a dual-Supabase, pre-launch rewards web application. It is not yet production-certified. The uploaded archive's test suite passed after the local corrections listed below: **66 tests passed, 0 failed** on Node.js v22.16.0.

Passing automated tests must not be represented as proof of live Supabase connectivity, a successful Render deployment, security certification, or capacity for 5,000 concurrent users.

## Architecture found in the source

- **Project A — Identity:** Supabase Auth, user profiles, verification, support conversations, and support administrator permissions.
- **Project B — Rewards:** player records, mining sessions, daily claims, referral rewards, reward ledger, audit events, and wallet summaries.
- **Node.js backend:** authenticates users against Project A, derives the canonical UUID from the verified user token, then makes privileged calls to Project B. Project B secrets are intended to remain server-side.
- **Browser:** one registration/login experience; it should not make direct privileged calls to Project B.

This is a reasonable separation for the current simulator, provided both project schemas, grants, keys, and production configuration are verified against the actual hosted projects.

## Corrections made in this reviewed copy

### 1. Supabase modern secret-key headers

The original backend used the configured secret key as both the `apikey` value and an `Authorization: Bearer ...` value in privileged calls. Current Supabase documentation says modern `sb_secret_...` keys are not JWTs and should be sent in the `apikey` header, not as Bearer tokens.

The reviewed copy now:
- sends modern server secret keys in `apikey` only;
- sends an actual user's Supabase access JWT as `Authorization: Bearer <user JWT>` where user-scoped calls require it; and
- includes a regression test to prevent secret-key/Bearer confusion.

### 2. Missing wallet summary migration

The backend's `GET /api/wallet` calls `rewards_wallet_summary`, but the uploaded archive did not include the SQL definition. Added:

`sql/rewards/04_wallet_summary.sql`

The function computes available balance, pending balance, total earned, earnings by reward type, and the ten latest ledger entries from Project B tables. It is declared `SECURITY DEFINER`, uses a constrained search path, revokes execution from `PUBLIC`, `anon`, and `authenticated`, and grants execution to `service_role`.

**Important:** this migration was reviewed statically but has not been run against a live or local PostgreSQL instance in this environment. Apply it to a staging Project B and verify the function, ownership, grants, and returned data before relying on it.

### 3. Production SQLite behavior

The server previously initialized the local SQLite database even when the Supabase backend mode was configured. The reviewed copy now initializes SQLite and runs legacy local migrations only when Supabase mode is not active. A regression test checks that production Supabase mode does not create the SQLite file.

### 4. Browser access-token persistence

The frontend previously persisted the short-lived access token in `localStorage`. The reviewed copy now keeps the access token in page memory and restores sessions through the HttpOnly refresh-token cookie. This reduces persistent token exposure, but it does not eliminate XSS risk: the current page still has inline JavaScript and a permissive inline-script CSP.

### 5. HSTS configuration

The server now enables HSTS when the configured `APP_URL` is HTTPS, in addition to the explicit `HTTPS=1` setting. This is intended for TLS terminated by the hosting proxy. Verify the deployed origin is HTTPS and that the service is actually behind the trusted TLS proxy before release.

### 6. Documentation alignment

Updated the main README and SQL installation guide to distinguish Project A from Project B and to flag the old one-project migrations as historical. Added a review note to the earlier migration handoff so its historical statements are not mistaken for live verification.

## Tests performed

Executed from the project directory:

```sh
npm test
node --check server.js
node --check supabase-api.js
```

Results:
- Node.js: `v22.16.0`
- Automated test suite: **66 passed, 0 failed**
- Backend JavaScript syntax checks: passed
- Secret-key header regression: passed
- Production SQLite initialization regression: passed
- Browser token-persistence static regression: passed
- HSTS configuration static regression: passed
- Wallet migration static security-property regression: passed

The suite includes local and mocked Supabase behavior. It does not replace database execution or end-to-end testing against hosted services.

## Open findings — do not mark as fixed yet

1. **Live Supabase verification:** confirm the actual Project A and Project B schemas, key types, role grants, RLS, function ownership, Auth configuration, email templates/SMTP, redirect URLs, and user isolation in staging.
2. **Wallet SQL execution:** apply `04_wallet_summary.sql` on staging Project B and test it with a real test account. Verify grants and returned amounts.
3. **CSP/XSS:** `script-src` still allows `unsafe-inline`; the page contains inline scripts and inline event handlers. Refactor them into external scripts and event listeners before tightening CSP.
4. **Rate limiting:** login and support throttles are process-local. Use a shared rate-limit store before running multiple app instances or relying on limits for abuse prevention.
5. **Email abuse controls:** add application-level per-IP and per-account throttling and monitoring for forgot-password and resend-verification routes.
6. **Referral recovery and abuse:** add a durable reconciliation mechanism for Project B outages during registration, plus risk-based anti-abuse controls before referral rewards are treated as meaningful.
7. **MFA/passkeys:** TOTP MFA and passkeys are not implemented. Require and test MFA for administrators before public support operations.
8. **Password reset session policy:** verify whether all other sessions are revoked after password reset in the live Supabase configuration; implement an explicit policy.
9. **Admin bootstrap/recovery:** verify the intended owner admin, restricted role assignment, recovery procedure, and immutable audit trail in the hosted database.
10. **Browser/device testing:** exercise full registration, confirmation, login, refresh, logout, mining, claims, referrals, help chat, human handover, and administrator reply flows in real mobile and desktop browsers.
11. **Load testing:** no 5,000-user or concurrent-claim load test was performed. Define realistic concurrency and request rates, test them, and inspect database/compute/egress metrics before claiming capacity.
12. **KYC:** no KYC integration is implemented. It should remain out of scope for the free simulator unless a future feature and legal assessment justify identity checks.
13. **Real token functionality:** Send, Receive, Swap, Stake, custody, and blockchain transfer functions are not enabled. Keep them visibly locked/coming soon until separately designed, reviewed, and approved.
14. **Render plan/cost:** `render.yaml` selects the `starter` plan. Confirm plan pricing, region, environment variables, health check, and persistence requirements in the owner account before applying a Blueprint.

## Deployment safety sequence

1. Back up the live projects and export schema/metadata before any changes.
2. Create or confirm a separate staging environment; never test migrations destructively on production.
3. Compare actual Project A and Project B schemas with the migration files.
4. Apply only missing migrations to staging, one at a time; validate data, grants, and RLS after each step.
5. Configure Render environment variables using private dashboard settings; never put secrets in Git or browser code.
6. Run real staging end-to-end tests and check logs without printing secret values.
7. Run browser tests and realistic concurrent-load tests.
8. Review all findings and obtain explicit owner approval before production migration or deployment.

## Scope limitations

This report and corrected package are based on the uploaded source archive. No live Supabase database mutation, Render deployment, credential rotation, production migration, or production data change was performed. The session did not provide callable project operations for the connected Supabase/Render services. PostgreSQL execution tools (`psql`/Docker) were also unavailable locally. No claim of full security, legal compliance, audit certification, or 5,000-concurrent-user capacity is made.
