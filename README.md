# Anchorline Pilot — autonomous news-driven paper trading

<!-- CI badge: add yours once the repo is on GitHub: [![ci](https://github.com/<you>/<repo>/actions/workflows/ci.yml/badge.svg)](https://github.com/<you>/<repo>/actions/workflows/ci.yml) -->

Anchorline Capital (a family office in Coimbatore managing the savings of 14 families) is piloting an AI system that
trades US stocks in a **$100,000 Alpaca paper account**, entirely on its own, while India sleeps (US market ≈ 8:00 pm –
2:30 am IST). It reads public filings and news, opens a position **only because of a specific news event**, follows
strict risk rules, sells within **three trading days**, writes a checkable reason with a working news link for every
trade, learns which sources to trust from closed-trade outcomes, follows condition changes that Karthik sends by email,
emails a daily report before each US open (including quiet days) and serves a dashboard for three users.

> **Rules decide, AI reads. The system can learn whom to trust. It can never learn to take more risk — only Karthik's
> email changes risk limits.**

**Paper account only. No live account, no real money, no margin, no shorting. Not investment advice.**

| | |
|---|---|
| Live dashboard | your Vercel URL — set it as `NEXT_PUBLIC_SITE_URL` |
| Pilot email address (send + read) | the single Gmail address in `GMAIL_ADDRESS`, shown in every page and email footer |
| Condition changes accepted from | `squad_1@pg27.mesaschool.co` only |
| Family demo link (F-07) | `/family/F-07?k=<token>` — token = first 16 hex of HMAC-SHA256(`FAMILY_TOKEN_SECRET`, `"F-07"`); the sidebar "Family view (F-07)" link carries it |
| Model | Gemini Flash (`gemini-3.8-flash`), strict JSON, Zod-validated, rules-only fallback |

## Two books, one codebase

| Book | Account | Days (ET) | Reports go to | Purpose |
|---|---|---|---|---|
| **PRACTICE (X)** | its own Alpaca paper account | 15–18 Dec 2026 | `PRACTICE_REPORT_TO` only | shake-down; Week 0 |
| **PILOT (P)** | the graded Alpaca paper account | 17–23 Dec 2026 (extends if Karthik emails) | `REPORT_TO` (squad_1@…) | the assessed pilot; Week 1+ |

Orders carry `client_order_id = ANC-<X|P>-T###-ENTRY` (exits `-EXIT-<RULE>`), so any order in Alpaca maps to
`/trades/P-T###`. The two books never share keys; identical account numbers halt entries. PILOT places nothing before
its start date and a "Pilot account clean" check runs on /health before 17 Dec.

**Weeks.** Week 0 = the whole PRACTICE book. Week 1 = the first 5 trading days of PILOT (17, 18, 21, 22, 23 Dec).
Week N = each next 5 trading days while the pilot runs (Alpaca calendar; half-days count). Week 0 vs Week 1 is labelled
"practice vs pilot — different accounts". No profit targets are shown anywhere.

## How a tick works (every minute)

```
cron-job.org (1 min, primary) ─┐
GitHub Actions (5 min, backup) ─┴─► POST /api/tick  (Bearer CRON_SECRET; lease lock → one tick at a time)
  1 ingest   SEC 8-K · Benzinga (Alpaca News) · Business Wire · PR Newswire · FDA · Fed · halts · FX · earnings · VIX
  2 cluster  same story from several publishers → one event (R-S2); stale / round-up items skipped with a reason
  3 filter   universe R-U1…R-U7 (exchange, price ≥ $5, liquidity, instrument type, entity check) BEFORE any AI spend
  4 read     Gemini reads the event → strict JSON (type, direction, materiality, verbatim quote); quote verified in text
  5 score    0–100 = trust 25 + event 25 + corroboration 15 + price/volume confirmation 20 + freshness 15 − penalties
  6 gates    R-01…R-15 per book (paper guard, account config, cash floor, caps, halts, earnings, window, link resolves…)
  7 order    bracket GTC limit (stop by ATR, target by R multiple) — stops are held at the broker
  8 exits    stop/target · breakeven ratchet · trailing stop · adverse news · trims · horizon time-stop · flatten orders
  9 learn    closed trade vs S&P 500 / sector ETF over the identical window → Beta trust update (losses 1.25×, 3% fade)
 10 inbox    Gmail IMAP every 2 min (Inbox, Spam, All Mail) → classify → apply / decline / answer / ignore
 11 reports  daily report per book at 7:15 pm IST (before the 8 pm IST open), quiet days included
```

## Components Map

Regenerated 16 Dec from the code (`lib/`, `app/`, `scripts/`). GitHub renders this diagram directly; a PNG copy for docs/ is still to be exported.

```mermaid
flowchart LR
  subgraph Trigger
    T1[cron-job.org · 1 min]
    T2[GitHub Actions · 5 min backup]
    T3[Inbound email · IMAP every 2 min]
  end
  subgraph Input
    I1[SEC 8-K · Benzinga · Business Wire · PR Newswire · FDA · Finnhub news watchlist]
    I2[Alpaca prices · bars · calendar · account]
    I3[Nasdaq halts · Finnhub earnings/profile · FRED VIX · Fed · FX]
    I4[Gmail: privacy filter → authorised / pilot-related / personal hash only]
  end
  subgraph Context
    C1[Config version — set ONLY by Karthik's email<br/>presets: trade more / be conservative]:::human
    C2[Source trust · Beta · losses 1.25× · 3% fade]
    C3[Event weights + horizons · 90-day calibration]
    C4[Positions · sectors · account per book]
  end
  subgraph Processing["Rules — deterministic (lib/rules, lib/pipeline)"]
    P1[Cluster R-S2 + corroboration] --> P2[Universe R-U1…R-U8] --> P3[Score out of 92 → 100] --> P4[Gates R-01…R-17 · R-01b PA · R-16 sector] --> P5[Size · reason R-17 · bracket at broker]
    P6[Exits: stop · target · breakeven · trailing R-X3b · horizon time-stop R-X9 · news · trims]
    P7[Learning · weekly ledger · readiness]
  end
  subgraph AI["AI — Gemini Flash reads & writes, never trades"]
    A1[Event reader · quote verified · horizon hint shown only]
    A2[Email interpreter]
    A3[Ask Anchorline · read-only tools]
    A4[Reason / lesson / letter writers · numbers post-checked]
  end
  subgraph Output
    O1[Alpaca PRACTICE orders]
    O2[Alpaca PILOT orders]
    O3[Daily reports · wrap · acks · alerts]
    O4[Dashboard · family letter · PDF · /selftest]
  end
  subgraph Lab["Separate — never in graded views"]
    L1[Calibration replay]
    L2[Simulation lab · schema sim]
  end
  T1 & T2 --> I1 & I2 & I3
  T3 --> I4
  I1 --> P1
  I2 & I3 --> P3
  I4 --> A2 --> C1
  C1 & C2 & C3 & C4 --> P3
  A1 -. reads .-> P3
  P5 --> O1 & O2
  P6 --> O1 & O2
  P7 --> C2
  A4 --> O3 & O4
  A3 --> O4
  L1 --> C3
  classDef human fill:#c6f432,stroke:#3d5200,color:#000
```

The only human control point is **Karthik's email** (lime): it sets the envelope (limits, pauses, blocked sectors,
flatten, hold days, pilot end). Nothing else — not AI, not learning, not the dashboard — changes risk.

Spoken version (6 boxes, 90 s): **Trigger → Collect → Rules decide → AI reads/explains → Act & deliver → Learn** (see VIVA.md).

## Nine checks

| # | Check | Answer | Evidence | Where it shows |
|---|---|---|---|---|
| 01 | Problem real? | Yes | Analyst spends 2 h every trading day; no record of why calls were made | /why |
| 02 | Workflow repeated? | Yes | Every trading day: read → judge → act | Health (ticks) |
| 03 | Input available? | Yes | SEC EDGAR, Alpaca News, Business Wire, PR Newswire, FDA, Fed, Finnhub, FRED — free, legal, linkable | Sources |
| 04 | Output valuable? | Yes | A placed, sized, rule-checked trade + daily report + go-live verdict | Overview, email |
| 05 | Impact measurable? | Yes | Analyst 2 h/day → ~10 min (brief); rule breaches = 0; trades with a working link = 100%; return vs S&P 500 | Compliance board, Weekly history |
| 06 | ROI worth it? | Yes | AI cost measured per call (cents–$1/day) vs ~500 analyst hours/yr, in ₹ | Costs |
| 07 | Failure risk OK? | Yes | Worst normal trade ≈ 0.3% of portfolio, < 2% on a 20% gap; halts gate; circuit breakers; stops held at broker | Risk gates, Health |
| 08 | Judgment protected? | Partial — no human allowed live | Humans set the envelope by email; the system can't exceed it or learn more risk; go-live stays a committee decision | Conditions, Readiness |
| 09 | Owner clear? | Yes | Karthik owns the rules and receives every alert; the system owns execution | Footer, alerts |

## How we read the brief

Where a sentence can be read two ways, we pick the reading that satisfies both literally:

- **"Sold within three trading days."** Time-stop at 3:45 pm ET on the 3rd trading day **counting the entry day as day 1**
  (Mon entry → sell by Wed 3:45 pm ET; 15 min before the close on half-days). This satisfies both "within 3 days of
  buying" and "by the 3rd trading day".
- **"No single stock above 10%."** New entries are capped at 9%; any position that drifts above 9.8% is trimmed back to
  9% at the next tick. If Karthik lowers the limit, trims follow the new limit in both books.
- **"Never run out of cash."** Margin multiplier forced to 1 and shorting disabled on the account (verified every tick,
  entries halt on drift); long-only; cash after any order, including open buy orders, stays ≥ 10% of equity.
- **"At least 20 completed trades."** Completed = a buy and its full sell (round trip), per book; trims are part of the
  same trade. The quality bar never moves to hit 20 — "a quiet day can pass without one".
- **"Opened because of a specific news event."** Every entry stores the event, its URL (checked to resolve before the
  order), a verbatim quote, the score breakdown and the gates passed.
- **"A source that keeps leading it wrong counts for less."** Beta trust per publisher and channel; three wrong calls in
  a row → red-flagged (can only corroborate; shadow-tracked so it can earn trust back).
- **"Follow it from then on."** Each authorised email creates a new config version with an effective time; open
  positions are brought inside new limits; the ack states before → after and the effect on open positions.
- **"Other emails may arrive."** Only the exact authorised address (and no SPF/DKIM fail) can change conditions; spoofs
  are logged without reply; rule-breaking requests (margin, live account, shorting, ignore rules) are declined; requests
  signed by someone else asking for more risk are politely refused; questions are answered from the records.
- **One mailbox, kept private.** A dedicated mailbox couldn't be created; the system uses one Gmail (one identity, R4)
  with a privacy filter: only the authorised sender and pilot-related mail are stored. Pilot-related = a reply in one of
  our threads (In-Reply-To/References matches a Message-ID we sent), "Anchorline" in the subject or body, or "Karthik" /
  "Anand" in the display name. Everything else is personal: only a SHA-256 of its Message-ID, received time, folder and
  kind are kept — never sender, subject or body, never sent to AI, never shown (Inbox and Health show a count). Mail is
  read with BODY.PEEK (never marked read); personal mail is never moved out of Spam or labelled; stored mail gets the
  Gmail label "Anchorline".
- **"Each evening before the US market opens."** Reports at 7:15 pm IST, i.e. before the 8:00 pm IST open, on every
  trading day of each book, quiet days included.

## How it decides — details (V2–V4)

### Books and weeks
Two books on two different Alpaca paper accounts: **PRACTICE (X)** 15–18 Dec and **PILOT (P)** 17–23 Dec (the graded
account). Every book checks its account number starts with "PA" (R-01b) and that the two books use different
accounts; PILOT places nothing before 17 Dec. Week 0 = the whole PRACTICE book; Week 1 = the first 5 trading days of
PILOT; Week N = each next 5 trading days. /weeks has a book filter and a week selector; CSV at /api/export/weeks.

### Score out of what's available
The score has 100 points: trust 25, event 25, corroboration 15 (incl. insider buying 5), confirmation 20 (incl.
attention spike 3), freshness 15, minus penalties. The insider and attention feeds are switched off, so 8 points can
never be earned: while a feed's flag is off the score is raw ÷ 92 × 100 ("scored out of 92 … rescaled" in the Why
panel). Turning a feed on puts its points back. Thresholds stay 60 (half size) and 70 (full size).

### How trust works
Each source (channel, and publisher underneath it) has a Beta(a, b) trust starting from its tier prior. When a trade
closes, its return minus the benchmark's (S&P 500, or the sector ETF) over the same window gives s = clamp(0.5 +
excess/8%, 0, 1). A right call adds w × s to a; a wrong call (s < 0.5) adds **1.25 ×** w × (1 − s) to b. Once a source
has 3 or more outcomes, its evidence first **fades 3%** toward the prior, so old results matter less. Three wrong calls
in a row → red-flagged: it can only corroborate and is shadow-tracked to earn trust back. One loss never bans a source.

### Holding horizons
Each event is INTRADAY (sold by 3:45 pm ET the same day) or MULTI_DAY (sold by 3:45 pm ET on trading day 3). The type's
default applies unless the 90-day calibration replay has n ≥ 15 for that type; then the day its median excess peaks
decides. On 16 Dec's data analyst upgrades and product launches peak at day 3, so they are MULTI_DAY; executive
appointments and "other positive" are INTRADAY. The AI's suggestion is shown, never used.

### Sector limits
At most 3 positions and 30% of the portfolio per sector (GICS sectors from Finnhub's industry; unknown = its own
sector "Unknown"). Both are conditions Karthik can change by email (1–10 positions, 10–60%). Overview shows the largest
sector; the daily report lists sector exposure.

### Trailing stop and written reason
After the breakeven ratchet, once price reaches entry + 1.5 × stop distance, the broker's stop leg is replaced with
max(entry, peak − 1 × stop distance) — at most once a minute, only upward, recorded in `orders`. Before any order the
system writes the reason (≥ 80 characters, with the news URL and the verified quote); without it the trade is refused
(R-17).

### Privacy filter
One Gmail is used (a dedicated mailbox couldn't be created). Only mail from the authorised sender and pilot-related
mail is stored; everything else is reduced to a SHA-256 of its Message-ID, time and folder — never sender, subject or
body, never sent to AI, never shown. Details under "How we read the brief".

### Simulation lab
`npx tsx scripts/simulate.ts` replays the last 5 completed US sessions of Alpaca news and 15-minute bars through the same
rule code (rules-only read, universe gates, score, bands, gates that have history, sizing, cash floor, R-16, R-17,
horizons, brackets with breakeven and trailing stop, time-stops, learning) on an imaginary $100,000, filling at the
next bar's open + 0.1%. Results go only to the Postgres schema `sim` and the "Simulation lab" tab, labelled "Simulation
— not real trades, not the graded account". Halts, the earnings gate, the link check, AI reads and corroboration are not
replayed (no history, or by design). Latest summary in DECISIONS.md.

## Sources

| Source | Tier | Role | Why |
|---|---|---|---|
| SEC EDGAR 8-K (atom + primary doc + EX-99) | A | trade | the company's own legal filing; fastest authoritative signal |
| Business Wire (M&A feed) | A | trade | issuer press releases, verbatim |
| PR Newswire | A | trade | issuer press releases, verbatim |
| FDA press releases | A | trade | approvals / rejections for listed drug makers |
| Alpaca News (Benzinga) | B | trade | broad, fast, tagged with tickers |
| Finnhub company news | C | trade (held tickers) | extra coverage of positions we hold; paywalled links dropped |
| Nasdaq trading halts | — | context | R-13 halt gate (with a stale-quote proxy if the feed is unreachable) |
| Finnhub earnings calendar / surprises / profile | — | context | R-14 earnings gate, contradiction check, sector |
| FRED (VIXCLS, release calendar) · Fed press releases | — | context | regime (R-15) and macro calendar for the brief |
| Frankfurter (ECB) FX | — | context | live ₹ conversion |

**Considered, not used:** GlobeNewswire (returns 403 to automated clients — we do not spoof user agents); SEC Form 4
insider feed and Wikipedia page-view attention (deferred — feed off; scores rescaled out of 92); LinkedIn, X/Twitter, Hunter.io, Apollo.io (scraping /
personal data — out of scope); paid terminals (not free). Full list on /sources.

## Run locally

```bash
npm install --legacy-peer-deps
cp .env.example .env.local   # fill in values
npm run db:push              # create tables in Neon
npm run dev                  # http://localhost:3000
npm run tick                 # run one tick against your paper accounts
npm test                     # unit tests (rules golden set + email set)
```

Other scripts: `npm run calibrate` (rules-only replay of 90 days of Alpaca news → event-type weights; add `-- --apply`
to write them), `npm run rehearsal` (injects the email golden set as [REHEARSAL] emails, runs the real processor,
restores config v1; refuses once PILOT has started), `npm run integration` (§12 broker test on the PRACTICE paper
account only: 1-share limit bracket 50% below market, client_order_id round-trip, duplicate-id refusal, paper guard,
margin 1× / no-shorting with a naked short that must be rejected, then cancel; PILOT is only read before and after).

## Deploy

1. Push to GitHub → import in Vercel (region `iad1`, same as Neon us-east-1). Set every variable from `.env.example`;
   `NEXT_PUBLIC_SITE_URL` = the production URL.
2. `npm run db:push` once against the production database.
3. **cron-job.org (primary scheduler):** create a job — URL `https://<site>/api/tick?src=cronjob`, every 1 minute,
   method POST, header `Authorization: Bearer <CRON_SECRET>`, timeout 60 s.
4. **GitHub Actions backup:** add repo secrets `SITE_URL` and `CRON_SECRET`; `.github/workflows/tick.yml` fires every
   5 minutes. Both sources appear on /health.
5. Gmail: 2-step verification on, create an app password, put the address and app password in `GMAIL_ADDRESS` /
   `GMAIL_APP_PASSWORD`. IMAP must be enabled.

## Repository map

`lib/rules` scoring, reading, sizing (pure) · `lib/pipeline` signals + books (gates, orders, exits) · `lib/learning`
trust · `lib/inbox` IMAP + classifier · `lib/report.ts` daily email · `lib/metrics.ts` the one set of numbers used by
every page, email and Ask · `lib/ai` Gemini client, prompts, Ask · `lib/golden.ts` golden set (unit tests + /selftest) ·
`app/(dash)` dashboard · `app/family` token-gated family view + PDF · `scripts/` calibrate, rehearsal, local tick.

Docs: [REQUIREMENTS.md](REQUIREMENTS.md) · [PLAN.md](PLAN.md) · [DECISIONS.md](DECISIONS.md) ·
[QUESTIONS.md](QUESTIONS.md) · [VIVA.md](VIVA.md)
