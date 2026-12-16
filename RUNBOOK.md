# Runbook — pilot week (17–23 Dec 2026)

Draft written 16 Dec (V4 C-3); finalised in Phase C. All times IST. The US session runs 8:00 pm – 2:30 am IST.
Site: the value of `NEXT_PUBLIC_SITE_URL` (your Vercel production URL) · Repo: your own private GitHub repo.
**This is for you to act on. The system never pauses itself on anyone's say-so except Karthik's email.**

## Every morning (after the 2:30 am close, ~10 minutes)

1. **Health** (`/health`): no red items. Check in order:
   - last tick within 2 minutes;
   - both accounts "PA…" and different;
   - margin ×1 and no shorting;
   - Pilot "account clean" before 17 Dec 8 pm, then reconciled (no orphan positions);
   - AI failures under 5% in the last hour;
   - "Daily report · Pilot" shows last night's report as **sent**.
2. **Overnight trades** (`/trades?book=P`): for each new trade open its Why page. Check:
   - the news link opens;
   - the quote is in the article;
   - the exit rule makes sense (stop, target, trailing, time-stop, news).

   Any trade without a working link is a real breakage (see below).
3. **Daily report email** arrived at `squad_1@…` (and the PRACTICE one at your own address until 18 Dec). Its first
   line is a stale-data warning only if something was late.
4. **Inbox** (`/inbox`): every email from Karthik has an action and an ack marked *sent*. A condition change shows as
   a new version on `/conditions` with before → after.
5. **Compliance board** (`/`): largest position ≤ 10%, lowest cash ≥ 0 (floor 10%), oldest hold ≤ day 3, breaches 0.
6. **/selftest**: all pass.

## What counts as a real breakage (fix allowed during the freeze)

- Ticks stopped or failing for more than 10 minutes in market hours.
- An order placed without a news link, quote or reason; a position above the limit not trimmed at the next tick.
- An exit that should have happened (time-stop, stop) and didn't; an orphan position at the broker.
- A daily report or an ack not sent within its window.
- Anything touching the wrong account (PILOT before its start, or a test order on PILOT).
- A page that errors (500) on a graded path: `/`, `/trades/*`, `/weeks`, `/owner`, `/family/F-07`, `/health`.

Not a breakage: a quiet day with no trades; a near-miss; a stale context feed (FX, earnings) that the page labels.

## How to hot-fix safely during the freeze

1. Write down the time and the symptom in `DECISIONS.md` first: "17 Dec, HH:MM IST, FIX: … because …".
2. Prefer switching off over changing code. Feature flags on `/admin` (password in `.env.local`):
   - `entries_enabled`: stops new entries; exits and brackets keep working;
   - `ai_enabled` and `second_opinion_enabled`: fall back to the rules-only read;
   - `reports_enabled`;
   - `inbox_enabled`;
   - `ask_enabled`.
3. If code must change: smallest diff, then `npx tsc --noEmit && npx vitest run && npx next build`, commit, push,
   `vercel deploy --prod`. Avoid deploying between 8:00 pm and 2:30 am IST unless the breakage is live.
4. If a deploy makes things worse, roll back to the previous production deployment:
   ```bash
   vercel rollback
   ```
5. Re-check `/health` and `/selftest`; log the outcome in `DECISIONS.md`.

## If something goes badly wrong — pausing entries (document only; never act without me)

- **Normal path (authorised):** Karthik emails "Pause new trades until <day>". The system applies it as a new
  conditions version and acks it. Open positions keep their stops at the broker and their time-stops.
- **Operator switch:** `/admin` → `entries_enabled` = off. New entries stop at the next tick; exits, trims, brackets,
  reports and the inbox keep running. Turn it back on the same way. Log both in `DECISIONS.md`.
- **Close one position now:** `/admin` → "Force exit" with the ticker (sells at the next tick, exit rule CONFIG).
- **Close everything:** only on Karthik's instruction ("close everything by <time>"), which the system applies itself.
- Never place or cancel orders by hand in the Alpaca dashboard. The engine reconciles each tick and would flag them
  as orphans.
