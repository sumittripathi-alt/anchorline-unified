# Requirements ledger

Every binding sentence of the brief (must / should / every / each / only / never / always / within), the rule that
implements it, the test that proves it and where it shows. Status: **P** = proven on production, **L** = proven
locally (unit test or local run), **N** = not proven yet. Statuses are updated after deploy.

| ID | Brief says | Implementation | Test / proof | Shows on | Status |
|---|---|---|---|---|---|
| Q-01 | "Use only the paper account. Do not open or use a live trading account, and do not connect any real money." | `paperGuard()` throws unless the base URL is `paper-api.alpaca.markets`; checked every tick and before every order | code path; /health; `npm run integration` (16 Dec: guard refuses a live URL before any request) | header badge, /why | P (integration) |
| Q-02 | "the system must run entirely on its own" | cron-job.org every minute + GitHub Actions backup → `/api/tick`; no trading button exists | /health ticks | Health | N (needs deploy + cron) |
| Q-03 | trading days and hours | Alpaca `/v2/calendar` + `/v2/clock`; never hard-coded | G-03, G-15 | Weeks | L |
| Q-04 | "Every position must be opened because of a specific news event." | entry requires a scored event with URL; R-12 link check before the order | trade page | /trades/[id] | L (code) |
| Q-05 | "sold within three trading days" | sell-by 3:45 pm ET on trading day 3, entry = day 1; R-X7 time-stop; capped at book end | G-03 | Overview sell-by countdown | L |
| Q-06 | "No single stock may be more than 10% of the portfolio." | entry cap 9%, trim at 9.8% → 9% (R-X6), new limit via email → R-X8 | G-04, G-10 | Compliance board | L |
| Q-07 | "the account must never run out of cash" | margin ×1 + no shorting enforced & verified; cash floor 10% incl. open buys (R-03) | G-02; `npm run integration` (16 Dec: margin 1×, naked short → HTTP 403 "not allowed to short") | Compliance board | P (margin/shorting) · L (cash floor) |
| Q-08 | "at least 20 completed trades" | round trips per book; quality floor never lowered | G-17 | hero tile X/20, readiness | N (during pilot) |
| Q-09 | "a quiet day can pass without one" | score bar 60/70 fixed; quiet-day report section lists near-misses and why | report builder | daily email | L |
| Q-10 | "Every trade needs a written reason … including the news it came from" | reason written at entry from stored facts (AI smoothing, template fallback) + link + quote | trade page | /trades/[id] | L (code) |
| Q-11 | "chooses which public news and filings to follow, and how far to trust each source" | channel registry with tiers; Beta trust per publisher/channel | /sources | Sources | L |
| Q-12 | "a source that keeps leading it wrong counts for less over time" | Beta update after each close; probation / red-flag ladder; shadows | G-07, G-08 | Sources "What changed" | L |
| Q-13 | "Karthik will email … expected to follow it from then on" | authorised email → config version + ack + trims in both books | E-01…E-12 live rehearsal 12/12 on production DB | Conditions | P (rehearsal) |
| Q-14 | "Other emails may also arrive" | spoof → logged, no reply; rule-break → declined; non-Karthik loosening → refused; question → answered | E-06…E-09 live rehearsal | Inbox | P (rehearsal) |
| Q-15 | "Each evening before the US market opens … a short email report … On a quiet day he still expects to hear" | report per book at 7:15 pm IST; quiet-day section | report preview `/api/report` | email | N (needs Gmail) |
| Q-16 | reports to / changes from squad_1@pg27.mesaschool.co | `REPORT_TO`, `AUTHORIZED_SENDER`; exact-address + SPF/DKIM check | E-07 | Inbox | L |
| Q-17 | dashboard for Karthik, one family, Mr Anand | Overview/Trades/Costs; /family/F-07?k=; /owner | page load | all | L |
| Q-18 | "A link that does not open scores zero." | R-12 HEAD/GET 200 within 5 s before every entry; paywalled Finnhub links dropped | trade notes `linkStatus` | trade page | L (code) |
| Q-19 | week-on-week history | Week 0 practice, Week 1+ pilot, Δ ▲/▼ | G-15, G-16 | Weekly history | L |
| Q-20 | no social scraping | not used; listed under Considered, not used | — | Sources | L |
| R3 | never lose an input | every item/email stored before processing with status/skip reason | DB | Inbox, Health | L |
| R4 | one identity | single Gmail for send + read, shown in footers; P0-2 privacy filter (authorised / pilot / personal → hash only) | tests/privacy.test.ts; 16 Dec purge + live Inbox/Health count; test email arrived | footer, Inbox | P |
| R5 | match generously, decide strictly | exact From + no spf/dkim fail; In-Reply-To handled; quoted history stripped | E-07, E-10 | Inbox | L |
| R6 | ack within 10 minutes | inbox polled every 2 min, processed same tick | — | Inbox | N (needs Gmail) |
| R7 | same number everywhere | all views use `lib/metrics.ts` | code | all | L |
| R8 | escalate on doubt | conservative reading + confirm; injections ignored and logged | E-05, N-06 | Inbox | L |
| R9 | visible health | /health + banner on every page | page | Health | L |
