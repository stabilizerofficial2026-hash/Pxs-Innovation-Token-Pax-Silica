# Wallet dashboard: what changed, tests, and what is still locked

This is a dashboard for server-reported pre-launch reward balances, not a cryptocurrency wallet. The app has no token issuance, blockchain connection, custody, or transfer capability. This document describes repository code and prior handover claims, not a current live database verification.

## Modified files
- `public/index.html`: Home is now the wallet dashboard. New: wallet hero, locked Send/Receive/Swap/Stake
  actions, announcement, mining overview, daily rewards with Claim Now, wallet overview, balance by source,
  recent transactions, launch date, security status. Removed from Home: the coin hero video (it was attached to every
  screen through a shared slot), and the simulated network, hash-stream and system panels. Mining, Rewards,
  Profile and Settings are unchanged.
- `supabase-api.js`: new `GET /api/wallet` (totals and history from Project B only).
- `test/rewards.test.js`: wallet endpoint tests (recorded amounts only, non-blockchain reference, server-side key use).
- `sql/rewards/04_wallet_summary.sql`: Project B summary function migration (present in the repository; live application is not verified here).
- `sql/cleanup/01_remove_legacy_rewards_from_identity_project.sql`: cleanup migration; its live application is a prior handover claim, not verified here.

## Database changes reported by the prior handover
- Project A: removed unused reward tables and functions (row counts were 0 before removal). Sign-up now creates the profile only.
  Support tables, roles and profile policies are unchanged. Verified: sign-up still creates a profile; 4 support tables intact.
- Project B: added `rewards_wallet_summary(player_id)`, callable only by the server's secret key. The handover reported checking it inside a rolled-back transaction; that check was not repeated for this code change.

## Data rules (how the screen gets its numbers)
- Balances, totals, source shares and transactions come from Project B rows only. Nothing is estimated in the browser.
- A source share is shown as a percentage only when the total is above zero; otherwise the screen shows "—".
- Transaction references are internal ledger references (`PXS-` + 8 characters). They are not blockchain IDs.
- Daily claim button is enabled only when the server-side 24-hour rule allows it; the server still enforces it.
- Mining countdown: time until the session reaches its cap (from the server's session end time).

## Deliberate omissions (not in the data, so not shown)
- "+12.5% vs last week" and any weekly performance: there is no historical data to support it.
- "2FA Enabled" and "Wallet Connected": no MFA enrolment and no wallet connection exist. Shown as
  "Not set up" and "No wallet connected".
- "Your Account is Secure" banner: replaced by the explicit status rows.

## Verification limits
- Backend unit tests use local fixtures and mocked Supabase responses; run `npm test` for the current result.
- No SQL was run against a database for this update. Prior handover database checks are not independent verification of current staging.
- Not verified here: browser tests on phone and desktop layouts, visual match to the reference, or performance measurement.

## Still locked or unavailable
- Send, Receive, Swap, Stake: locked, show "Coming Soon". Clicking shows the approved message. No forms, no transactions.
- Wallet transfers, swap, staking: not implemented.
- Two-factor sign-in (MFA): not implemented.
- Wallet connection: not implemented.
- Weekly performance: no data source.
- Withdrawals and cash value: not available. Rewards are pre-launch reward points, not issued tokens.

## Deployment
- No new environment variables. Project B variables (from the two-project setup) must be set on Render.
- Run `npm test`. Then deploy. Without Project B, the dashboard loads but shows "Rewards are temporarily unavailable".

## Open decisions
- Product name and launch date are tracked in `SUPABASE_STATUS.md`.
- Browser testing on phone and desktop is required before launch.
