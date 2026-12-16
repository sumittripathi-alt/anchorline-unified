# Anchorline — Deploy Checklist (Vercel · Neon · cron-job.org · GitHub Actions)

Every variable name below is exactly what the code reads (`lib/env.ts`). Generate secrets with `openssl rand -hex 32`.

## 1. Neon (database)
1. Create a Neon project (region **US East / aws-us-east-1**, next to Vercel `iad1`).
2. Copy the **pooled** connection string → this is `DATABASE_URL`.
3. Locally: put `DATABASE_URL=...` in `.env.local`, then run:
   ```bash
   npm install --legacy-peer-deps
   npm run db:push        # creates all tables, incl. trade_debates, audit_chain, ai_feedback
   ```
   Re-run `npm run db:push` after any schema change.

## 2. Vercel (Project → Settings → Environment Variables, scope: Production + Preview)
| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled string |
| `NEXT_PUBLIC_SITE_URL` | your production URL, e.g. `https://<project>.vercel.app` (no trailing slash) |
| `ALPACA_TRADING_BASE_URL` | `https://paper-api.alpaca.markets` (anything else halts every tick — R-01) |
| `ALPACA_PILOT_KEY_ID` / `ALPACA_PILOT_SECRET_KEY` | graded PILOT paper account (number must start `PA`) |
| `ALPACA_PRACTICE_KEY_ID` / `ALPACA_PRACTICE_SECRET_KEY` | optional — leave **both** blank for Single-Book (PILOT only) mode; if set, must be a *different* paper account |
| `GEMINI_API_KEY` | Google AI Studio key |
| `GEMINI_MODEL` | `gemini-3.5-flash` (default if unset) |
| `OPENROUTER_API_KEY` | optional fallback on Gemini 404/429/503 |
| `OPENROUTER_MODEL` | `google/gemini-3.5-flash` (default) |
| `AI_COST_CEILING_USD` / `ASK_DAILY_COST_CEILING_USD` | `3` / `1` |
| `GMAIL_ADDRESS` / `GMAIL_APP_PASSWORD` | sender mailbox + 16-char App Password (2FA on) |
| `AUTHORIZED_SENDER` | Karthik's address — the only one that can change conditions |
| `REPORT_TO` | Pilot report recipient |
| `PRACTICE_REPORT_TO` | Practice report recipient (optional in Single-Book mode) |
| `FINNHUB_API_KEY` / `FRED_API_KEY` | free-tier keys |
| `SEC_USER_AGENT` | `AnchorlineCapitalPilot/1.0 (you@yourdomain)` — SEC requires a contact |
| `CRON_SECRET` | random hex — Bearer token for `POST /api/tick` |
| `FAMILY_TOKEN_SECRET` | random hex — signs family links |
| `ADMIN_PASSWORD` | password for `/admin` (blank = admin disabled) |

Then **Redeploy**. Fonts are self-hosted, so the build needs no Google Fonts access.

## 3. cron-job.org (primary scheduler, every minute)
- URL: `https://<NEXT_PUBLIC_SITE_URL>/api/tick?src=cron`
- Method **POST**, schedule **every 1 minute**, timeout 60 s
- Header: `Authorization: Bearer <CRON_SECRET>`
- Overlap is safe: a 58-second lease lock lets only one tick run.

## 4. GitHub Actions secrets (backup scheduler + CI)
Repo → Settings → Secrets and variables → Actions:
- `SITE_URL` = same value as `NEXT_PUBLIC_SITE_URL`
- `CRON_SECRET` = same value as in Vercel

`.github/workflows/tick.yml` calls `/api/tick?src=github` every 5 min; `ci.yml` runs type-check + tests.

## 5. Smoke test after deploy
1. `/health` → no red items; "Environment: all required variables set".
2. `curl -X POST -H "Authorization: Bearer $CRON_SECRET" $SITE/api/tick` → `{"ok":true,...}`.
3. `/api/audit/verify` → `"verified": true`.
4. `/selftest` → all checks pass.
5. Toggle the theme on `/`, `/trust`, `/owner` — Light is the default.
