# PXS — Independent review status (13 December 2026)

This file supersedes earlier audit summaries in this repository. It distinguishes changes made in the local reviewed copy from items that have not been verified against the owner's live Supabase or Render services.

## Verified in this local review

- Unit tests use local fixtures and mocked Supabase responses; they do not prove live service behavior.
- `node --check server.js` and `node --check supabase-api.js`: passed.
- Production Supabase mode no longer initializes or migrates local SQLite. SQLite remains for local/legacy development mode.
- Browser access tokens are now held in memory rather than stored in `localStorage`; session restoration uses the HttpOnly refresh-token cookie.
- The app now enables HSTS when its configured `APP_URL` is HTTPS (or when `HTTPS=1` is explicitly set).
- Modern Supabase `sb_secret_...` keys are sent as `apikey` only. They are not sent as `Authorization: Bearer` credentials. User access JWTs continue to be sent as Bearer tokens.
- Added `sql/rewards/04_wallet_summary.sql`, the Project B function required by `GET /api/wallet` and missing from the source archive.
- Updated the main README and SQL setup guide to distinguish Project A (identity/support) from Project B (rewards), and to flag old single-project migrations as historical.

## Open items — must be resolved before public production launch

| Priority | Item | Why it matters / required next step |
|---|---|---|
| Critical | Live Supabase verification | This review could not connect to the owner's projects. Verify key types, schema, roles, grants, migrations, Auth settings, and real end-to-end flows in staging. |
| Critical | SQL execution | The newly added wallet-summary migration was statically reviewed but not executed against PostgreSQL. Apply and test it on Project B staging before production. |
| High | Content Security Policy | `script-src` still allows `unsafe-inline`, because the page contains inline scripts and event handlers. Refactor those into external scripts/event listeners, then remove `unsafe-inline`. |
| High | Shared rate limiting | Login and support throttles are in-memory and per-instance. Use a shared store or database-backed rate-limit mechanism before horizontal scaling. |
| High | Recovery/email throttling | Supabase-mode forgot-password and resend-verification routes need application-level IP/account throttling and abuse monitoring. |
| High | Referral reconciliation/abuse | If Project B is unavailable during signup, player/referral provisioning is deferred; a durable reconciliation job and anti-abuse checks are needed before referral rewards are meaningful. |
| High | Browser/device verification | No real-browser matrix was run in this review. Test mobile and desktop, signup, email confirmation, session refresh, logout, support handoff, and empty/error/loading states. |
| High | Load testing | No 5,000-user or concurrent-claim test was run. Do not claim a capacity target until realistic load tests pass and Supabase/Render metrics support it. |
| Medium | MFA/passkeys | TOTP MFA and passkeys are not implemented in this package. Require MFA for administrators before production support operations. |
| Medium | Password reset session revocation | Confirm whether password reset revokes all other sessions in the live Supabase configuration; implement explicit revocation if required by the chosen recovery policy. |
| Medium | Account enumeration | Registration currently may reveal whether a username/email exists. Review error behavior and abuse controls. |
| Medium | Referral/self-referral abuse | Add sensible device/IP velocity checks, abuse review and a policy for shared households/networks without automatically punishing legitimate users. |
| Medium | Admin bootstrap and recovery | Verify the owner admin is provisioned securely, role changes are audited, and lost-admin recovery is documented. |
| Low | Service plan/cost | `render.yaml` selects the `starter` plan. Confirm current Render price and resource needs in the owner's account before applying the Blueprint. |

## Not included / not enabled

- KYC vendor integration or identity-document collection.
- TOTP MFA or passkeys.
- External wallet connection or real-token transfers.
- Send, Receive, Swap and Stake; these must remain locked/coming soon.
- Mainnet deployment, token issuance, price feeds or exchange listings.
- A third-party security audit or penetration test.

## Important architecture and product boundaries

- Project A is the identity/support project; Project B is the rewards database. The browser must not connect directly to Project B or receive either project secret key.
- The backend derives the Project B player ID from the verified Project A access token; never accept a browser-supplied player ID or reward amount.
- Mining is a time-based simulator, not proof-of-work.
- PXS displayed in the application is a pre-launch reward balance, not an issued token, money, or a guaranteed asset.
- Do not claim affiliation with or endorsement by the official U.S.-led Pax Silica initiative.
- Do not invent prices, token supply, audit status, partnerships, listings, transaction hashes, or government approval.

## Limits of this review

This was a local source-code and test review of the uploaded ZIP. It was **not** a live penetration test or an audit of the hosted services. The environment did not expose callable Supabase or Render project operations during this review, and no production credentials were requested. `psql` and Docker were not available, so the new SQL function was not executed locally. Live Supabase migrations, Render deployment, SMTP, browser rendering, concurrent-load behavior, and real-user flows remain unverified.
