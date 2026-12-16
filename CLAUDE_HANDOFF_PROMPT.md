# Claude Code Handoff Prompt — Anchorline Capital (All-in-One Package)

Upload **`anchorline-unified-v2.zip`** into Claude (it already contains the unified backend, pre-wired Light+Dark CSS tokens, and all 8 dual-theme Google Stitch screens in `design/stitch/`—you do NOT need to upload a second zip) and paste the prompt below.

---

```text
You are completing the final wiring and UI skinning for **Anchorline Capital**, a unified TypeScript (Next.js App Router + Drizzle ORM + Neon PostgreSQL + Vercel) autonomous news-driven US equities paper-trading platform.

### WHAT IS ALREADY BUILT INSIDE `anchorline-unified-v2.zip`
Do NOT rewrite the core engine or recreate CSS tokens from scratch. Everything below is already in the zip:
1. **Core Rules, Execution & Learning (`lib/rules/`, `lib/pipeline/`, `lib/alpaca/`, `lib/learning/`, `lib/inbox/`):**
   - Strict paper-only guard (`paper-api.alpaca.markets` + `PA*` account prefix), 10% single-stock cap (entries ≤ 9%, auto-trim > 9.8%), cash floor ≥ 10%, long-only/no-margin, 3-trading-day inclusive exit deadline, broker-held GTC bracket orders (ATR stop + R-multiple target + breakeven ratchet + upward trailing stop).
   - Market context gates: Nasdaq trading halts (`R-13`), Finnhub earnings blackout (`R-14`), FRED VIX regime (`R-15`), sector limits (`R-16`), verbatim quote verification (`R-17`).
   - Supports **Two-Book (`PRACTICE` + `PILOT`)** OR **Single-Book (`PILOT` only)** if `PRACTICE_ALPACA_API_KEY` is blank.
   - Ask Anchorline read-only grounded AI chat (`/api/ask`), Anand Mode Shadow Book (`lib/shadow.ts`), Bayesian benchmark-relative source learning, Gmail privacy filter + Karthik email directives, live ₹ INR FX, Family Statement PDF (`/family/[id]/statement`), `/selftest` (41+ checks), and Simulation Lab.
2. **Merged Upgrades Already Added:**
   - `lib/ai/debate.ts` — Adversarial Bull vs. Bear Debate + Fundamental Impact + `"whatIfNothing"` (`tradeDebates` table).
   - `lib/audit/ledger.ts` + `GET /api/audit/verify` — Tamper-evident SHA-256 hash-chained audit ledger (`auditChain` table).
   - `GET /api/trust` — 3-Level Trust Layer API (Formulas → SHA-256 Audit Trail → Bull/Bear & AI Confidence).
   - `GET/POST /api/feedback` — AI Feedback Log (`aiFeedback` table, hash-chained into `auditChain`).
   - `lib/reports/generator.ts` + `POST /api/reports/generate` — Multi-Step Stakeholder Report Generator (Karthik Committee, Mr Anand Owner, Family Statement in JSON + printable HTML).
3. **Google Stitch Dual-Theme Frontend Reference + Pre-Wired Tokens:**
   - `app/globals.css` and `app/layout.tsx` are ALREADY pre-wired with **every Stitch Light + Dark color token** (`bg-light-surface dark:bg-dark-surface`, `bg-light-surface-card dark:bg-dark-surface-card`, `text-emerald dark:text-emerald-bright`, etc.), `Inter` + `JetBrains Mono` fonts, and **`defaultTheme="light"`** (Light Mode default, Orven Carbon Dark Mode toggle secondary).
   - `design/stitch/DESIGN_SYSTEM.md` + all 8 dual-theme HTML screens (`design/stitch/01_karthik_overview.html` through `08_sources_health.html`) are bundled right in the repo—every HTML file already contains both Light and `dark:*` Tailwind classes.

### YOUR EXACT TASKS (STAY FOCUSED TO SAVE TOKENS)
1. **Wire the 4 New Backend Modules into the Live Tick & Signals Pipeline:**
   - `lib/pipeline/signals.ts`: for any candidate with `score >= 60`, call `runAdversarialDebate(...)` (`lib/ai/debate.ts`), apply its bounded `confidenceDelta` (`[-8, +8]`) to the score (never overriding `R-01..R-17`), and save it linked to `signalId` / `tradeId`.
   - `lib/pipeline/books.ts`, `lib/inbox/process.ts`, `lib/learning/learn.ts`: call `recordAuditEvent(...)` (`lib/audit/ledger.ts`) on order submit/fill, risk veto, Karthik config change, and source trust update.
   - `lib/sources/feeds.ts` + `lib/tick.ts`: add `ingestEdgarForm4()` (SEC EDGAR Atom `type=4`) and `ingestCnbcEarnings()` (CNBC Earnings RSS) using the existing `guarded(...)` pattern.
   - `lib/ai/client.ts`: add optional `OPENROUTER_API_KEY` fallback if Gemini Direct returns 404/429/503, and default `GEMINI_MODEL` safely to `gemini-2.5-flash`.
2. **Port the 8 Dual-Theme Stitch Screens (`design/stitch/01..08`) to Live Next.js Components:**
   - **Theme Polarity Rule:** Keep **Light Mode as default** (`defaultTheme="light"` in `app/layout.tsx`) and **Orven Carbon Dark Mode** (`#0D0D0F` / `#151517` / `#22C55E` / white CTAs) via the top-bar toggle. Use the pre-wired tokens in `app/globals.css`—do not hardcode `bg-white` or `text-slate-900` without `dark:` pairs, and ensure SVG/Recharts strokes & gridlines switch via CSS variables (`var(--line)`, `var(--good)`, `var(--muted)`).
   - Skin the persistent shell (`components/chrome.tsx`: 240px left sidebar, Role Switcher, bottom-left `Ask Anchorline` launcher, 60px top bar with `⌘K` + Theme Toggle) and port:
     - `01_karthik_overview.html` → `app/(dash)/page.tsx`
     - `02_ai_reasoning_drawer.html` → reusable Right Slide-Over Drawer component (`components/TradeReasoningDrawer.tsx`) wired to trade/signal rows + `POST /api/feedback`
     - `03_trust_layer.html` → `app/(dash)/trust/page.tsx` wired to `GET /api/trust`
     - `04_ask_anchorline.html` → `app/(dash)/ask/page.tsx` (and quick launcher) wired to `POST /api/ask`
     - `05_anand_boardroom.html` → `app/(dash)/owner/page.tsx` (including Anand Mode Shadow Book vs Disciplined Portfolio)
     - `06_family_portal.html` → `app/family/[id]/page.tsx` (strict HMAC token-gated pro-rata USD + ₹ view + PDF Statement button)
     - `07_reports_digest.html` → `app/(dash)/reports/page.tsx` wired to `POST /api/reports/generate` & `GET/POST /api/feedback`
     - `08_sources_health.html` → `app/(dash)/sources/page.tsx` & `app/(dash)/health/page.tsx` (with live SHA-256 chain status + 41/41 `/selftest`)
3. **Verify & Deploy Readiness:**
   - Run `npm install --legacy-peer-deps`, `npx tsc --noEmit`, `npm test`, and `npm run build` — fix any type, lint, or hydration errors.
   - Verify Light Mode loads by default, Dark Mode toggles cleanly across all 8 views + charts with zero flash, and no friend URLs remain (`NEXT_PUBLIC_SITE_URL` everywhere).
   - Output the exact step-by-step env var checklist for Vercel, Neon (`npm run db:push`), `cron-job.org` (1-min `POST /api/tick`), and GitHub Actions Secrets (`SITE_URL`, `CRON_SECRET`).
```