# PXS Coin — Goals and plan

## What we are building
A premium, mobile-first hybrid web app (installable PWA) for the PXS Coin pre-launch rewards
programme and the wider PXS ecosystem. It keeps the approved theme (dark navy, cyan, green) and
the approved coin art.

## Rules we keep (from the brief and the audits)
- Frontend first. Backend starts only after the frontend is approved.
- Nothing simulated is presented as real. Mining, network, prices and activity are labelled
  "Simulated", "Sample" or "Mock". Balances are "pre-launch reward balances", not a token or cryptocurrency.
- The PXS Token is not issued. No screen, page or message may say it exists, trades, or has value.
- No secrets in code. Supabase keys come only from environment variables.
- The whitepaper needs legal review before it is published.

## Phase 1 — Frontend (current)
| Area | Status | Notes |
|---|---|---|
| Intro (logo splash, 3 swipeable slides) | Done | Shown once per browser |
| Register / Log in / Forgot / Reset | Done (UI) | Needs the backend to work for real |
| Visible form labels, contrast | Done | Checked by calculation, not in a browser |
| Home dashboard | Done | Sample panels labelled |
| Mining Node simulator | Done | Simulated; real reward logic is in the backend |
| Daily rewards | Done (UI) | Real claim logic is in the backend |
| Wallet | Placeholder | "Soon" |
| PXS Token status page | Done | States "not issued" |
| Mining statistics | Done | Session history empty until stored |
| Referrals | Done | Real link and counts; payouts need the backend |
| Achievements | Done | Computed from the account |
| Notifications | Empty state | Waits for backend data |
| Transactions | Empty state | Ledger table is ready in SQL |
| Security | Partial | Email status real; password change and 2FA "Soon" |
| Profile + flag picker | Done | Flag saved on this device for now |
| Settings + install card | Done | Install card appears only when the browser allows |
| Whitepaper | Done | Needs legal review before publishing |
| Community | Mock | Labelled Mock |
| Help & Support | Done | FAQ uses only true facts; support contact not set up |
| PWA: manifest, icons, service worker | Done | Works only on the HTTPS site; not tested on a device |
| Loading and error states | Not built | Required before approval |
| Desktop alignment | Built | Not checked in a browser |

## Phase 2 — Backend (after frontend approval)
1. Run `sql/01`–`05` on a **staging** Supabase project; fix anything that fails.
2. Connect the backend to staging; test sign-up, verification, login, mining, daily reward and referrals end to end.
3. Close the backend items in `docs/AUDIT.md`.
4. Decide the username and wording questions (see the audit).

## Phase 3 — Security and launch readiness
- Independent review of the auth flow, the functions, and the rate limits.
- Production email (SMTP), monitoring, backups, incident steps.
- Legal review of the name, the wording, the whitepaper and the regional rules.

## Phase 4 — Token (future, not started)
Only after legal review, a chosen blockchain, an audited contract, and a published allocation.
The whitepaper describes this as a plan, not a promise.

## Gates
- **Gate A — Frontend approved:** owner signs off the screens on phone and desktop.
- **Gate B — Backend integrated:** staging tests pass; no open high-severity items.
- **Gate C — Launch:** legal review done, production checks done, owner approval.
