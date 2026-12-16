# Anchorline Capital — Deployment Handover for Audit (16 Dec 2026, 19:10 IST)

Purpose: give an independent reviewer (Gemini) full context to audit the code and the live deployment.
No secret values are in this document. Secrets live only in Vercel / Cloudflare settings.

## 1. What the system is
Autonomous, news-driven **US equities paper-trading** platform. Paper only (Alpaca `paper-api.alpaca.markets`).
- Stack: Next.js 16.5.1 (App Router, Turbopack), React 19, Tailwind 4, Drizzle ORM 0.45 on Neon Postgres, deployed on Vercel (`iad1`).
- Every minute a scheduler POSTs `/api/tick` (Bearer `CRON_SECRET`). Each tick: ingest news feeds → cluster events → score signals (rules R-01..R-17) → Bull/Bear AI debate for score ≥ 60 (bounded ±8 adjustment, never overrides rules) → bracket orders on Alpaca paper → hash-chained audit ledger.
- Two books: **PILOT** (graded, `P`) and **PRACTICE** (`X`), each a separate Alpaca paper account.
- AI: Gemini direct (`gemini-2.5-flash`), OpenRouter fallback on 404/429/503, rules-only if both fail.

## 2. Where everything lives
| Thing | Location |
|---|---|
| Code | GitHub `sumittripathi-alt/anchorline-unified` (private), branch `main` |
| App | https://anchorline-unified.vercel.app (Vercel team "Sumit", project `anchorline-unified`) |
| Database | Neon `anchorline-db` via Vercel Marketplace, region Washington D.C. (iad1); `DATABASE_URL` (pooled) + `DATABASE_URL_UNPOOLED` auto-injected |
| Scheduler (primary) | Cloudflare Worker `anchorline-tick` (account "Default account"), cron `* * * * *`; source in `scripts/cloudflare-tick-worker.js` |
| Scheduler (backup) | `.github/workflows/tick.yml`, every 5 min — **not active yet** (repo secrets not set) |
| Brokers | Alpaca paper: PILOT acct `…S3TO`, PRACTICE acct `…PZLU` (same Alpaca login, two paper accounts) |

## 3. Changes made during this deployment (beyond the code handoff)
- `package.json`: added `vercel-build` = `drizzle-kit push && next build`. Schema is applied on every build, non-destructive (no `--force`, so a data-dropping change fails the build instead of deleting data). Vercel build command = `npm run vercel-build`, install = `npm install --legacy-peer-deps`, Node 22.
- `drizzle.config.ts`: uses `DATABASE_URL_UNPOOLED` for DDL, falls back to `DATABASE_URL`.
- `scripts/cloudflare-tick-worker.js`: new. `scheduled()` calls `POST {SITE_URL}/api/tick?src=cron`; `fetch()` triggers a manual tick and returns the result.
- Vercel Authentication (SSO protection) turned **off** for the project so external schedulers and family links can reach it.
- cron-job.org was abandoned (sign-up failed); Google Cloud Scheduler abandoned (needs billing). Cloudflare Workers chosen (free, no card).

## 4. Verified live (13:39 UTC)
- Build + deploy: READY. Tables created by build.
- `/api/audit/verify`: `verified: true`.
- Scheduler: Cloudflare cron ticks arriving every minute (`src=cron`), last tick status **ok**.
- Alpaca: both accounts connected; R-01b (account starts with `PA`) passes for both; books use different accounts; margin ×1 / no-shorting verified; PILOT account clean (0 orders, 0 positions).
- Feeds OK: SEC 8-K, SEC Form 4, CNBC, Alpaca/Benzinga (360 items), Business Wire, PR Newswire, FDA, Nasdaq halts, Fed releases, ECB FX. GlobeNewswire deliberately dropped (403 to bots).

## 5. Open items (must fix before relying on it)
1. **AI calls: 10/10 failed, reason "other"** (last hour). `GEMINI_API_KEY` is present. Error text is stored in table `ai_calls.error` — not yet read. Suspects: invalid/restricted key, model name, or calls made before the key existed. `OPENROUTER_API_KEY` was being added at handover time; needs a redeploy after saving.
2. **Gmail not configured**: `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD` (16-char app password, 2FA on), `AUTHORIZED_SENDER` (only address allowed to change trading conditions — confirm it is Karthik's; template value `squad_1@pg27.mesaschool.co`), `REPORT_TO`, `PRACTICE_REPORT_TO`, optional `SEC_USER_AGENT` with a real contact. Practice daily report is scheduled 19:15 IST today and will not send until these exist.
3. Optional keys: `FINNHUB_API_KEY`, `FRED_API_KEY` (earnings calendar, VIX/release dates).
4. **Worker public URL** `https://anchorline-tick.sumit-tripathi.workers.dev` triggers a tick for anyone who visits it. Lease lock prevents overlap, but it should be closed: disable the workers.dev route (cron does not need it) or remove the `fetch` handler.
5. **Rotate secrets** that were exposed in the build chat: `CRON_SECRET` (Vercel + Cloudflare must match), `ADMIN_PASSWORD`, both Alpaca paper key pairs.
6. GitHub Actions backup scheduler: set repo secrets `SITE_URL` and `CRON_SECRET` (optional).
7. UI copy on Health still says "cron-job.org every minute" — should say Cloudflare Worker.

## 6. What to audit (suggested focus)
- **Safety rails**: R-01 paper-URL guard, R-01b `PA` prefix check, account separation (G-18), margin/no-shorting checks — confirm no path can reach a live endpoint.
- **AI bounds**: `lib/pipeline/signals.ts` + `lib/ai/debate.ts` — debate delta clamped to [-8, +8], NaN→0, cannot bypass rules; deterministic fallback when AI fails.
- **Audit ledger**: `lib/audit/ledger.ts` — canonical-JSON hashing, legacy-hash verification, `safeAudit` retry on duplicate seq, never blocks trading.
- **Tick endpoint auth**: `/api/tick` Bearer check, lease lock (58 s), behaviour on overlapping calls.
- **Email control channel**: `lib/inbox/process.ts` — only `AUTHORIZED_SENDER`, SPF/DKIM checks, ambiguous directives not applied, personal emails ignored and not stored.
- **Family portal**: `app/family/[id]/page.tsx` — HMAC token gate with `FAMILY_TOKEN_SECRET`; no cross-family data leak.
- **AI fallback**: `lib/ai/client.ts` — OpenRouter only on 404/429/503 or missing Gemini key; cost ceilings enforced.
- **Build-time schema push**: risk of `drizzle-kit push` prompting/failing in CI on ambiguous renames.

## 7. Test status at handover
`npx tsc --noEmit` clean · `npm test` 13 files / 116 tests pass · ESLint 0 errors (23 pre-existing warnings) · `npm run build` OK locally and on Vercel.
Not yet exercised live: a real trade (needs market hours + a signal ≥ threshold), AI debate, OpenRouter fallback, email in/out, daily report send.
