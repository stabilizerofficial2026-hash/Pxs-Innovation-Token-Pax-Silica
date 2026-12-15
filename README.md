# PXS Innovation Token — Pax Silica

A Cloudflare Workers + Supabase starter for the PXS mining-platform frontend.

## Current deployment

- Cloudflare Worker: `pxs-innovation-token`
- Primary identity project (Pax Silica A): `https://hfxpoeevktkbymnfovvk.supabase.co`
- Rewards project (PXS Rewards B): `https://ltljcxsyfhrychoxyugo.supabase.co`
- Chain target: Ethereum
- Token contract: not deployed
- Reward cadence: daily (not enabled until the ledger and payout controls are implemented)

## Safety status

This repository is a pre-launch starter. It does not claim real mining, token balances, hashrate, or payouts. Mining and payouts must remain disabled until the server-side ledger, anti-abuse controls, audit trail, and deployed token contract are verified.

Never put Supabase service-role keys, database passwords, wallet private keys, or signing secrets in frontend code or plain-text Worker variables. Use encrypted Worker secrets for privileged credentials and server-side authorization. Supabase publishable keys are safe for client exposure only when Row Level Security is correctly configured.

## Environment bindings

The Worker uses these public configuration bindings:

- `PAX_SILICA_SUPABASE_URL`
- `PAX_SILICA_SUPABASE_PUBLISHABLE_KEY`
- `PXS_REWARDS_SUPABASE_URL`
- `PXS_REWARDS_SUPABASE_PUBLISHABLE_KEY`

Legacy aliases currently supported:

- `SUPABASE_A_URL`, `SUPABASE_A_PUBLISHABLE_KEY`
- `SUPABASE_B_URL`, `SUPABASE_B_PUBLISHABLE_KEY`

Privileged values, when introduced, must be stored as encrypted Cloudflare Worker secrets, not regular variables.

## Local development

Install dependencies and run the project with the scripts defined in `package.json` once the app scaffold is added.

## Deployment

The Worker is deployed directly to Cloudflare. GitHub Actions automation should be added only after the repository's Actions and Workflows permissions are explicitly available.

## Roadmap

1. Add the responsive PXS dashboard frontend.
2. Integrate Supabase Auth with Pax Silica A.
3. Implement a server-authoritative mining-session ledger in Rewards B.
4. Add idempotent daily reward accrual, immutable ledger entries, abuse controls, and audit logs.
5. Verify Ethereum token contract and payout signer before enabling transfers.
