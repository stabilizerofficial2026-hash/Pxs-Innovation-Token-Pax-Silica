> **Review note (13 December 2026):** This is a historical deployment handoff written before the latest local code review. Its statements that Project A/Project B were inspected or migrations were applied are prior handoff claims, not independently verified by the current reviewer. The uploaded archive originally omitted `sql/rewards/04_wallet_summary.sql`; that migration has now been added. Before deployment, compare the actual live schema to all four current `sql/rewards/` migrations and verify the wallet-summary function on a staging Project B. Do not infer live status from this document alone.

# Two-project setup: what was done and how to run it

## Projects
| Role | Name | Project ref | Holds |
|---|---|---|---|
| A: identity | Pax Silica | hfxpoeevktkbymnfovvk | accounts, email verification, profiles, support, admin roles |
| B: rewards | PXS Rewards | ltljcxsyfhrychoxyugo | mining, daily rewards, referrals, ledger, audit, abuse events |

Both are in organisation PXS_Token, region ap-southeast-2. Project B was created at a $0/month quote.

## Architecture
```
Browser (no secrets)
   |  Bearer = Project A access token
   v
PXS server (holds SUPABASE_A_SECRET_KEY and SUPABASE_B_SECRET_KEY)
   |-- verifies token with A  -->  Project A (identity)   profiles, auth, support
   |-- player_id = verified A user id
   '-- secret-key RPCs/REST --->  Project B (rewards)     wallets, sessions, claims, ledger
```

## Migration status
1. Inspected Project A: all tables empty (0 users, 0 rows). No data moved.
2. Created Project B.
3. Applied to B, in order: `sql/rewards/01_rewards_schema.sql`, `02_rewards_functions.sql`, `03_rewards_security.sql`.
4. Tested B inside rolled-back transactions: see results below.
5. Backend switched to two projects. Tests: 59 of 59 pass.
6. NOT yet done: removing the old reward tables and functions from Project A. They are unused now but still
   present. Dropping them is destructive, so it needs your approval (their row counts are 0).

## Test results (actual)
- Database, Project B, rolled back: replays return the original result; a second start is refused; a second
  claim is refused; the daily reward pays once; referrals pay once and only when verified and after minimum
  mining; suspended accounts cannot mine; anon and authenticated roles cannot read tables or call functions.
- Unit tests: cross-project rules (player id from the token, no browser-chosen amounts, session-keyed claims,
  UTC-keyed daily claims, secret keys never crossed, outage gives 503 and no partial state, database refusals
  shown as written).
- NOT run: concurrent claim load test; live end-to-end through both real projects; browser tests.
- Known limitation: a claim that pays 0 PXS leaves no ledger row, so an exact replay of it is refused (not paid).

## Setup on Render (you do this; no keys are stored in the repository)
Set in the Render dashboard, marked secret:
```
SUPABASE_A_URL=https://hfxpoeevktkbymnfovvk.supabase.co
SUPABASE_A_PUBLISHABLE_KEY=<from Project A dashboard>
SUPABASE_A_SECRET_KEY=<rotated secret key for A>
SUPABASE_B_URL=https://ltljcxsyfhrychoxyugo.supabase.co
SUPABASE_B_SECRET_KEY=<secret key for B>
APP_URL=https://<your-render-service>
NODE_ENV=production
TRUST_PROXY=1
```
The server refuses to start in production if any of these are missing.

## Known gaps before launch
- Referral registration and the player row are retried on the next request if Project B is down at sign-up. A reconciliation job is still needed for referral rows.
- Login throttling and rate limits are in memory, per instance. A shared store is needed before scaling beyond one instance.
- Passkeys are not implemented and not verified as supported.
- Project A's old reward tables remain until you approve their removal.
- The current config and rewards schema use 27 March 2027. The launch date and final product name require owner confirmation; see `SUPABASE_STATUS.md`.
