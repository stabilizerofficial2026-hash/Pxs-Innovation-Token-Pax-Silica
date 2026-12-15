# PXS Coin — dual-Supabase Node.js application

This repository contains the PXS pre-launch rewards web application. It is a **simulated mining / pre-launch points application**, not a live token wallet. The current architecture uses two Supabase projects:

- **Project A — Identity:** Supabase Auth, user profiles, email verification, support conversations, support administrator roles and related account data.
- **Project B — Rewards:** player records, mining sessions, daily claims, referral rewards, reward ledger, audit events and wallet summaries.
- **Node.js server:** verifies every Project A access token, derives the canonical user UUID from that verified token, and performs privileged Project B operations. Project B secrets never go to the browser.

The browser has one account and one login. It does not connect directly to Project B.

## Current environment variables

Set these in the hosting provider's private environment settings. Do not commit real values or send them in chat.

| Variable | Project | Purpose |
|---|---|---|
| `SUPABASE_A_URL` | A | Identity project URL |
| `SUPABASE_A_PUBLISHABLE_KEY` | A | Public app key; still only used by the server in this implementation |
| `SUPABASE_A_SECRET_KEY` | A | Server-only elevated key |
| `SUPABASE_B_URL` | B | Rewards project URL |
| `SUPABASE_B_SECRET_KEY` | B | Server-only elevated key |
| `APP_URL` | App | Exact deployed application origin |
| `NODE_ENV` | App | `production` on Render |
| `TRUST_PROXY` | App | Set to `1` only when deployed behind the trusted Render proxy |

`PORT` is supplied by Render; locally it defaults to 3000. See `.env.example` for placeholder values.

**Important API-key detail:** modern Supabase `sb_secret_...` keys are not JWTs. This application sends them in the `apikey` header only. A real user access token is sent as `Authorization: Bearer <user JWT>`. Do not turn a secret key into a bearer token.

## Database setup — read before running SQL

This package includes historical single-project migrations under `sql/01_tables.sql` through `sql/05_checks.sql`. They are **not** the current two-project installation sequence. Do not paste those files into Project A or Project B as a batch.

### Project A — Identity

The current handover documentation says Project A was previously provisioned and its legacy reward objects were removed. Treat that as a reported prior state, not a live verification by this package. Before applying anything, inspect Project A's actual tables, functions, triggers, policies and data. Do not rerun legacy migrations or `sql/cleanup/01_remove_legacy_rewards_from_identity_project.sql` without a current backup and a reviewed diff.

`sql/06_support.sql` and `sql/07_support_bootstrap.sql` are Project A support setup scripts. Run only if the corresponding objects/bootstrap are not already present. Edit the bootstrap email placeholder to the intended owner account before executing it.

### Project B — Rewards

Apply these files to Project B in order, preferably on a staging project first:

1. `sql/rewards/01_rewards_schema.sql`
2. `sql/rewards/02_rewards_functions.sql`
3. `sql/rewards/03_rewards_security.sql`
4. `sql/rewards/04_wallet_summary.sql`

The fourth migration is included in this reviewed package because `supabase-api.js` calls `rewards_wallet_summary` and the earlier archive did not include its SQL definition. Verify the function and grants in the actual Project B database after applying it.

## Run locally

Requires Node.js 22.13 or later.

```sh
cp .env.example .env
# Fill placeholders locally. Never commit or upload the real .env.
npm start
npm test
```

The app reads environment variables from the process environment. For local development, load `.env` using your shell or `node --env-file=.env server.js`.

## Deploy to Render

The included `render.yaml` defines a Node web service. Connect a **private** Git repository, review the Blueprint before applying it, then set the secrets in Render's Environment page. Render supports setting secrets in its dashboard and applying them to the service at deploy time; do not place secret values in `render.yaml` or source control.

Before deploying, confirm:
- The `APP_URL` matches the actual deployed origin exactly.
- Supabase Auth Site URL and Redirect URLs include the exact origin.
- Production SMTP is configured and tested for confirmation and recovery emails.
- Project A and Project B migrations have been verified against the real databases.
- The service health endpoint and deployed browser flows have been tested.

The Render blueprint currently selects a paid `starter` plan. Review the selected plan and price in your Render account before applying it.

## Cloudflare Workers

A Cloudflare Workers build lives in `cloudflare/`. It uses the same API code, Durable Object rate limits, and Cron Trigger for attachment cleanup. Deploy steps and the audit are in `docs/CLOUDFLARE_AUDIT.md`. The Render build in this README is unchanged.

## Product and security boundaries

- Mining is a time-based simulator. It is not proof-of-work and does not represent real blockchain mining.
- PXS shown in the app is a pre-launch reward balance, not an issued ERC-20 token, cash, or a guaranteed asset.
- Send, Receive, Swap and Stake remain locked until separately implemented, security-reviewed and approved.
- No token price, exchange listing, transaction hash, partnership, audit, or government endorsement may be invented.
- KYC is not required for the free simulator by default. Reassess legal obligations before introducing real transfers, custody, exchange or other regulated services.

## Verification status

The automated suite uses local fixtures and mocked Supabase responses. Passing tests do **not** establish that live Supabase migrations have been applied, that Render is deployed correctly, or that a 5,000-user load target is met. Those require real staging and browser tests.
