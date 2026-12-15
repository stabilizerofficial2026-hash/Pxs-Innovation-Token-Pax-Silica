# PXS architecture

## Services

- Cloudflare Worker: public web application and server-side API boundary.
- Supabase A (Pax Silica): identity and account data.
- Supabase B (PXS Rewards): isolated mining session and reward ledger.
- Ethereum: intended settlement chain; token contract has not been deployed.

## Environment variable map

| Worker binding | Purpose |
|---|---|
| PAX_SILICA_SUPABASE_URL | Supabase A project URL |
| PAX_SILICA_SUPABASE_PUBLISHABLE_KEY | Supabase A publishable key |
| PXS_REWARDS_SUPABASE_URL | Supabase B project URL |
| PXS_REWARDS_SUPABASE_PUBLISHABLE_KEY | Supabase B publishable key |

Privileged credentials must be encrypted Worker secrets, never plain-text vars or repository files. Do not reuse the publishable key as a service credential.

## Trust boundaries

The browser is untrusted. Never accept a reward amount, hashrate, user ID, payout status, or transaction hash from a browser as authoritative. The server derives the authenticated principal, validates session state, calculates rewards, and writes ledger entries.

Use Supabase A to authenticate users. The Worker must verify the access token server-side before accessing Rewards B. Do not assume Supabase Auth user IDs are federated between projects; carry the verified A user UUID as the external principal in Rewards B.

## Reward lifecycle

1. Validate authenticated user and account status.
2. Enforce one active mining session per user and abuse/rate limits.
3. Calculate eligible activity on the server using versioned rules.
4. Create one daily ledger entry with a deterministic unique idempotency key.
5. Require review/approval before settlement.
6. Reconcile each Ethereum transaction against the approved ledger row and store the transaction hash exactly once.

## Launch gates

- RLS and database grants reviewed on both projects.
- Auth token verification and role checks tested.
- Abuse detection and rate limits deployed.
- Reward calculation reviewed and versioned.
- Idempotency and reversal flows tested.
- Ethereum contract deployed and independently verified.
- Payout signer protected by a managed signing system; never expose private keys.
- Monitoring, backups, audit logs, and incident procedures ready.

Mining and payouts are intentionally disabled in the current Worker.
