# PXS Innovation Token — Pax Silica

Responsive PXS dashboard starter built for Cloudflare Workers and the existing Supabase A/B project split.

## Current deployment

- Cloudflare Worker: `pxs-innovation-token`
- Identity: Pax Silica A — `https://hfxpoeevktkbymnfovvk.supabase.co`
- Rewards: PXS Rewards B — `https://ltljcxsyfhrychoxyugo.supabase.co`
- Chain target: Ethereum
- Token contract: not deployed
- Reward cadence: daily, not enabled

## Repository contents

- `worker.js` — responsive dashboard and health endpoint.
- `wrangler.toml` — Cloudflare Worker configuration.
- `supabase/rewards-b/001_mining_ledger.sql` — server-only session and reward-ledger schema for Rewards B.
- `docs/architecture.md` — trust boundaries, reward lifecycle, and launch gates.
- `.dev.vars.example` — local placeholders only.

## Local development

```sh
npm install
npm run dev
``

Deploy manually with:

```sh
npx wrangler deploy
``

## Worker bindings

Public configuration is configured in Cloudflare:

- `PAX_SILICA_SUPABASE_URL`
- `PAX_SILICA_SUPABASE_PUBLISHABLE_KEY`
- `PXS_REWARDS_SUPABASE_URL`
- `PXS_REWARDS_SUPABASE_PUBLISHABLE_KEY`

The Worker also currently retains the `SUPABASE_A_*` and `SUPABASE_B_*` aliases.

## Security and launch status

The current UI is a pre-launch dashboard. It does not represent simulated hashrate, balances, or earnings as real. Mining and daily payouts are disabled.

Never commit Supabase service-role/secret keys, database passwords, wallet private keys, or signing secrets. Privileged values belong in encrypted Cloudflare Worker secrets. Supabase publishable keys are safe for browser use only with correctly configured Row Level Security.

The Rewards B migration intentionally enables RLS without client policies. Apply it only after reviewing the target project and schema. No privileged server integration or payout signer has been configured yet.

## Launch gates

1. Integrate and verify Supabase A authentication.
2. Verify the authenticated principal server-side before any Rewards B operation.
3. Apply and review the Rewards B ledger migration and grants.
4. Implement server-authoritative mining sessions and anti-abuse controls.
5. Add daily reward accrual with deterministic idempotency, approvals, reversals, and reconciliation.
6. Deploy and independently verify the Ethereum token contract.
7. Protect payout signing with managed key custody and operational controls.
