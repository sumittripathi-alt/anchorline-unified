# Anchorline Capital — Deployment Handover for Audit (16 Dec 2026, 19:10 IST)

Purpose: give an independent reviewer (Gemini) full context to audit the code and the live deployment.
No secret values are in this document. Secrets live only in Vercel / Cloudflare settings.

## 1. What the system is
Autonomous, news-driven **US equities paper-trading** platform. Paper only (Alpaca `paper-api.alpaca.markets`).
- Stack: Next.js 16.5.1 (App Router, Turbopack), React 19, Tailwind 4, Drizzle ORM 0.45 on Neon Postgres, deployed on Vercel (`iad1`).
- Every minute a scheduler POSTs `/api/tick` (Bearer `CRON_SECRET`). Each tick: ingest news feeds → cluster events → score signals (rules R-01..R-17) → Bull/Bear AI debate for score ≥ 60 (bounded ±8 adjustment, never overrides rules) → bracket orders on Alpaca paper → hash-chained audit ledger.
- Two books: **PILOT** (graded, `P`) and **PRACTICE** (`X`), each a separate Alpaca paper account.
- AI: Gemini direct (`gemini-3.5-flash`), OpenRouter fallback on 404/429/503, rules-only if both fail.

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

## 5. Fixed after first deploy (19:15–19:25 IST)
- **AI 100% failing — two causes, both fixed.** (a) The Gemini key was pasted into Vercel with a line break → invalid HTTP header. New `secretEnv()` in `lib/env.ts` strips all whitespace from keys (Gemini, OpenRouter, Alpaca, Finnhub, FRED); test added. (b) `gemini-2.5-flash` was shut down on 16 Oct 2026 (Google deprecations page), so Gemini and OpenRouter both returned 404. Default and Vercel settings now `gemini-3.5-flash` / `google/gemini-3.5-flash`. AI calls now succeed.
- Health page now shows the latest AI error (strictly redacted: quoted strings and any 20+ char token-like run replaced with ***). Before the stricter redaction shipped, a fragment of the old Gemini key was visible on public `/api/health` for a few minutes — **that key must be rotated**.
- Cloudflare worker public URL (`*.workers.dev`) disabled; cron trigger does not need it.
- Health / Why page copy now says "Cloudflare Worker" instead of cron-job.org.
- Not changed by design: OpenRouter fallback still triggers only on 404/429/503 (per spec; test enforces that a bad key does not fall back).

## 5b. Open items
1. **Gmail not configured**: `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD`, `AUTHORIZED_SENDER` (confirm it is Karthik's; template `squad_1@pg27.mesaschool.co`), `REPORT_TO`, `PRACTICE_REPORT_TO`, `SEC_USER_AGENT`. The 16 Dec 19:15 IST Practice report could not send.
2. **Rotate secrets** exposed during the build chat or on /api/health: Gemini key, `CRON_SECRET` (Vercel + Cloudflare must match), `ADMIN_PASSWORD`, both Alpaca paper key pairs.
3. Optional: `FINNHUB_API_KEY`, `FRED_API_KEY`; GitHub Actions backup secrets `SITE_URL` + `CRON_SECRET`.
4. Review: `/api/health` is public and returns operational detail (account suffixes, error text). Consider gating detail behind `ADMIN_PASSWORD`.

## 5c. New free sources (added 19:58–20:20 IST, `lib/sources/extra.ts`)
| Channel | Role | What it does |
|---|---|---|
| `sec_13d` | trade (Tier A) | SEC Schedule 13D (new activist stakes > 5%, amendments skipped) → event type `activist_stake` (weight 0.6, MULTI_DAY). Both form spellings (`SCHEDULE 13D`, legacy `SC 13D`). Polled every 5 min in market hours. |
| `antitrust` | gate | FTC competition + DOJ Antitrust Division press feeds. A company named in a challenge / lawsuit / charge → **R-X10**: no new buys for 5 days. |
| `clinical_trials` | gate | ClinicalTrials.gov v2: industry Phase 2/3 trials TERMINATED / SUSPENDED / WITHDRAWN in the last 3 days, sponsor name-matched → **R-X10** for 3 days. |
| `treasury` | context | US Treasury daily par yield curve (3m/2y/10y/30y, 10y–2y spread, inversion) → kv `macro:treasury`. |
| `usaspending` | context | $100M+ federal contract awards, last 7 days → kv `context:awards`. Never a trade reason (lags announcements). |
| XBRL | debate | SEC `companyconcept` revenue / net income / cash / long-term debt, cached 24 h, 6 s budget, passed to the Bull/Bear debate (`debate-v2`). |
Audit focus: name-matching false positives in R-X10 (it can only block buys, never cause one); 13D pairing logic; debate still bounded ±8.
Deliberately not added: Wikipedia pageviews (ticker→article mapping error-prone), FMP (key + 250/day; SEC XBRL covers it).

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
