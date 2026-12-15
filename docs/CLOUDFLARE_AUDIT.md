# PXS Coin: Cloudflare audit and migration

Scope: the uploaded ZIP is the full PXS Coin web application, not only the icon set. This document covers the whole package.

## 1. Summary

The app is a plain Node.js server with no npm dependencies. It is not Cloudflare-ready as shipped. The Node server uses `node:sqlite`, `fs`, `http.createServer`, `setInterval` and in-memory rate limits. None of these work on Cloudflare Workers as written.

A Cloudflare build now lives in `cloudflare/`. The Render build is unchanged. The shared modules (`supabase-api.js`, `limiter.js`) run unmodified on both platforms, except for one change: rate limits are injected, so Cloudflare can store them in Durable Objects.

Test status: 140 of 140 tests pass. That is the original 133 plus 7 new Worker tests. These tests run against mocked Supabase and mocked static assets. They have not been run against a real Cloudflare account.

## 2. Blockers found (fixed in `cloudflare/`)

| # | Where | Problem on Workers | Resolution |
|---|---|---|---|
| 1 | `server.js` line 6 | `require('node:sqlite')` is not available on Workers. | The Cloudflare build is Supabase-only. The local SQLite and `data.json` migration path is not carried over. It was already documented as development-only. |
| 2 | `server.js` | `http.createServer`, `server.listen`, and `fs` static serving are Node-only. | `cloudflare/src/worker.mjs` exports a `fetch` handler. Static files come from the `ASSETS` binding (`../public`). |
| 3 | `server.js`, `limiter.js`, `supabase-api.js` | `setInterval` jobs. Workers do not keep timers alive between requests. | Attachment purge becomes a Cron Trigger (every 15 minutes). The cleanup loops are skipped on Workers. |
| 4 | `limiter.js`, `supabase-api.js` | Rate limits live in in-memory `Map`s. Each Worker isolate has its own copy, and isolates are recycled often. | Throttles now go through an injected limiter. On Cloudflare that limiter is a Durable Object (`RateLimiter`) with one object per key, so counts are exact and shared. |
| 5 | `server.js` (legacy path) | `crypto.scryptSync`, `createHash` and `timingSafeEqual` are Node APIs. | Only the SQLite path uses them. Supabase handles passwords, so the Workers build never calls them. |
| 6 | `supabase-api.js` | Uses `Buffer` for attachment checks. | `nodejs_compat` flag in `wrangler.toml`. |
| 7 | `server.js`, `limiter.js` | Reads configuration from `process.env`. Workers use `env` bindings. | `worker.mjs` reads `env`. The only remaining `process.env` read is `TRUST_PROXY`, which the Worker does not depend on. |
| 8 | `limiter.js` `clientIp` | Reads `req.socket.remoteAddress` and a plain `req.headers` object. | `http.mjs` builds that shape from the request. The client address is `CF-Connecting-IP`, which Cloudflare sets itself. |

## 3. Behavioral risks (addressed in the Cloudflare build)

- **Static files skip the Worker by default.** Without `run_worker_first = true`, Cloudflare serves matching files directly, and the CSP, HSTS and frame headers are lost. `wrangler.toml` sets this.
- **Trusting `X-Forwarded-For` is unsafe on Cloudflare.** The Cloudflare build uses `CF-Connecting-IP` only.
- **`APP_URL` must match the public origin exactly.** Supabase Auth redirect URLs and confirmation links depend on it. This applies to the custom domain and to any `*.workers.dev` address.
- **Two deployment targets now exist.** `render.yaml` and `cloudflare/wrangler.toml` can drift apart. Security fixes must be applied to both, or one target should be retired.

## 4. Open items (not resolved by this migration)

These are carried over from `docs/AUDIT.md` and still apply:

| Priority | Item |
|---|---|
| Critical | Live verification against the real Supabase Project A and Project B: migrations, grants, Auth settings, end-to-end flows. |
| High | CSP still allows `'unsafe-inline'`, because `index.html` and `admin/support.html` contain inline scripts and event handlers. Move them to external files, then drop `unsafe-inline`. |
| High | Forgot-password and resend throttles now use Durable Objects on Cloudflare. On Render they are still in-memory and per process. |
| High | No real-browser or device testing has been done for either build. |
| Medium | Load testing. Do not claim a capacity figure without it. |

## 5. Performance observations (icons and assets)

The icon set is mostly small and fine. Most of the weight is in a few large files:

| File | Size | Note |
|---|---|---|
| `public/assets/icons/app-512.png` | 521 KB | A 512px icon this size can usually be losslessly compressed substantially (for example with oxipng or squoosh). |
| `public/assets/icons/app-192.png` | 89 KB | Same. |
| `public/assets/icons/apple-touch-180.png` | 79 KB | Keep as PNG. iOS does not reliably accept WebP for apple-touch-icon. |
| `public/assets/pxs-logo.webp` | 533 KB | Re-encode at the display size actually used. |
| `public/assets/illustrations/about-global-network-hero.webp` | 244 KB | Consider a smaller variant for mobile. |
| `public/index.html` | 143 KB | Single file with inline CSS and JS. |

The other icons under `public/assets/icons/` are 4 to 8 KB each and need no change. Compression was not applied in this pass, because it changes brand assets and should be reviewed by the owner.

## 6. Deploying to Cloudflare

1. Install Wrangler and log in: `npm i -g wrangler`, then `wrangler login`. Workers Paid is recommended for production CPU headroom.
2. Edit `cloudflare/wrangler.toml`: set `APP_URL` to your public origin, and set the two `SUPABASE_*_URL` values.
3. Store secrets with `wrangler secret put`. Never put them in `wrangler.toml`:
   - `SUPABASE_A_PUBLISHABLE_KEY`
   - `SUPABASE_A_SECRET_KEY`
   - `SUPABASE_B_SECRET_KEY`
4. In Supabase Auth, set Site URL and Redirect URLs to the exact `APP_URL`.
5. Deploy from `cloudflare/`: `npx wrangler deploy`. The first deploy creates the `RateLimiter` Durable Object class from the migration in `wrangler.toml`.
6. Smoke test the deployed URL: load `/`, check the response headers include the CSP, sign up, confirm email, log in, mine, claim daily, send a support message, and check that the 11th wrong password returns 429.
7. Check the Cron Trigger and Durable Object limits for your Cloudflare plan. Limits change, so confirm them in Cloudflare's current documentation.

## 7. What was verified and what was not

Verified here:
- `node --check` passes on every changed file.
- The full test suite passes (140 tests).
- The Worker module loads under Node's ESM loader, including its CommonJS dependencies.
- The Worker, run under Node 22 with mocked Supabase, mocked assets and a fake Durable Object namespace, returns the expected responses: security headers, the `/admin/support` mapping, JSON 404s, 503 when unconfigured, 413 for oversized bodies, and the 11th wrong password returning 429 across separate requests.
- The Render entry point (`server.js`) starts and serves `/` and `/api/me` as before.

Not verified:
- `wrangler` build and deploy. The sandbox had no access to the npm registry, so Wrangler was not run.
- Real Durable Object behavior, including the `navigator.userAgent === 'Cloudflare-Workers'` check that disables the Node cleanup timer.
- Real Cloudflare Static Assets behavior, including `run_worker_first` and `html_handling`.
- The Cron Trigger.
- Supabase Project A and Project B, the live SQL, and real email delivery.
- Anything in a real browser.
