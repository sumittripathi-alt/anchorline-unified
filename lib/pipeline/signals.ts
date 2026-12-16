// ingest → cluster → universe filter → read (AI or rules) → context → score → signal.
// Signals are produced ONCE per event and shared by both books (§4.6).
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { normTitle } from "../sources/common";
import { channelTier, effectiveTrust, ensureSource, mean } from "../sources/registry";
import { bandAfterDowngrades } from "../rules/gates";
import { horizonFor, type CalRow } from "../rules/horizon";
import { ambiguousTickerOk, isAmbiguousTicker, writtenAsTicker } from "../rules/tickers";
import { rulesRead, quoteFound, INJECTION_RE, POSITIVE_TYPES, DEFAULT_WEIGHTS, family, type EventRead } from "../rules/read";
import { fundamentals, fmpContext } from "../sources/extra";
import { scoreSignal, bandFor, biggestGap, NEAR_MISS_BAND, type Band } from "../rules/score";
import { generateJson, MODEL_ID } from "../ai/client";
import { runAdversarialDebate, boundedDelta, linkDebate } from "../ai/debate";
import { EventReadSchema, EVENT_READER_SYSTEM, EVENT_READER_V, SECOND_OPINION_SYSTEM, SECOND_OPINION_V, eventReaderUser } from "../ai/prompts";
import { getAsset, snapshots, dailyBars, avgDollarVolume, atr14, type Snapshot, type Bar } from "../alpaca/data";
import { profile, earningsSurprise, latestMacro } from "../sources/context";
import { sectorOf, sectorEtf } from "../sectors";
import type { PilotConfig } from "../config/schema";
import { etDate, etMinutes, etToUtc, minutesAgo } from "../time";
import { calDay, type CalDay } from "../calendar";
import { kvGet, kvSet } from "../store";

/** Candidates at or above this score get the adversarial Bull/Bear debate. */
export const DEBATE_MIN_SCORE = 60;

const jaccard = (a: string, b: string) => {
  const A = new Set(a.split(" ").filter((w) => w.length > 2)); const B = new Set(b.split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
};

// ---------------- R-S1 corroboration check (v2 rules, P0-1) ----------------
// Clustering only merges near-identical headlines (Jaccard ≥ 0.6), so a press release on PR Newswire and the Benzinga
// story about it almost never merged and corroboration stayed 0. At scoring time we now look for OTHER publishers that
// carried the same ticker within 12 h before / 6 h after the event and whose own rules-read is the same event family
// (or whose headline overlaps ≥ 0.3). Each extra publisher counts once; any Tier A item (8-K, wire, FDA) sets Tier A.
export async function corroborate(ev: { ticker: string; earliestAt: Date | string; itemIds: string[]; publishers: string[]; hasTierA: boolean | null }, read: EventRead, headline: string) {
  const t0 = new Date(ev.earliestAt).getTime();
  const others = await db().select({ id: schema.newsItems.id, channel: schema.newsItems.channel, publisher: schema.newsItems.publisher, headline: schema.newsItems.headline, body: schema.newsItems.bodyText, tickers: schema.newsItems.tickers })
    .from(schema.newsItems)
    .where(and(sql`${schema.newsItems.tickers} @> ARRAY[${ev.ticker}]::text[]`, gte(schema.newsItems.publishedAt, new Date(t0 - 12 * 3600_000)), sql`${schema.newsItems.publishedAt} <= ${new Date(t0 + 6 * 3600_000).toISOString()}`))
    .limit(40);
  const pubs = new Set(ev.publishers); let tierA = !!ev.hasTierA; const matched: string[] = [];
  const nt = normTitle(headline); const fam = family(read.event_type);
  for (const o of others) {
    if (ev.itemIds.includes(o.id)) continue;
    const pub = o.publisher || o.channel;
    if (pubs.has(pub) && !(channelTier(o.channel) === "A" && !tierA)) continue;
    const rr = rulesRead({ channel: o.channel, headline: o.headline, body: (o.body || "").slice(0, 1500), tickers: o.tickers });
    const same = (rr.direction === read.direction && family(rr.event_type) === fam && rr.event_type !== "neutral") || jaccard(normTitle(o.headline), nt) >= 0.3;
    if (!same) continue;
    if (!pubs.has(pub)) { pubs.add(pub); matched.push(pub); }
    if (channelTier(o.channel) === "A") tierA = true;
  }
  return { independentPublishers: pubs.size, hasTierA: tierA, matched };
}

// ---------------- R-S2 clustering ----------------
export async function clusterNew(limit = 150, budgetMs = 15000) {
  const deadline = Date.now() + budgetMs; // leftover items stay "new" and are clustered next tick
  const ensured = new Set<string>();
  const items = await db().select().from(schema.newsItems).where(eq(schema.newsItems.status, "new")).orderBy(asc(schema.newsItems.publishedAt)).limit(limit);
  let created = 0, merged = 0, skipped = 0;
  for (const it of items) {
    if (Date.now() > deadline) break;
    const ageH = (Date.now() - new Date(it.publishedAt).getTime()) / 3600_000;
    if (ageH > 30) { await db().update(schema.newsItems).set({ status: "skipped", skipReason: "stale_over_30h" }).where(eq(schema.newsItems.id, it.id)); skipped++; continue; }
    if (it.tickers.length > 4) { await db().update(schema.newsItems).set({ status: "skipped", skipReason: "roundup_many_tickers" }).where(eq(schema.newsItems.id, it.id)); skipped++; continue; }
    const nt = normTitle(it.headline);
    const pub = it.publisher || it.channel;
    const tierA = channelTier(it.channel) === "A";
    let firstEvent: number | null = null;
    for (const tk of it.tickers) {
      const lo = new Date(new Date(it.publishedAt).getTime() - 2 * 3600_000); const hi = new Date(new Date(it.publishedAt).getTime() + 2 * 3600_000);
      const cands = await db().select().from(schema.events).where(and(eq(schema.events.ticker, tk), gte(schema.events.earliestAt, lo), sql`${schema.events.earliestAt} <= ${hi.toISOString()}`));
      const match = cands.find((e) => e.contentHash === it.contentHash || jaccard(e.normTitle || "", nt) >= 0.6);
      if (match) {
        const pubs = [...new Set([...match.publishers, pub])];
        const reopen = match.status === "scored" && minutesAgo(match.earliestAt) < 120 && !match.publishers.includes(pub);
        await db().update(schema.events).set({
          itemIds: [...match.itemIds, it.id], publishers: pubs, independentPublishers: pubs.length,
          hasTierA: match.hasTierA || tierA,
          earliestAt: new Date(Math.min(new Date(match.earliestAt).getTime(), new Date(it.publishedAt).getTime())),
          ...(tierA && !match.hasTierA ? { primaryItemId: it.id } : {}),
          ...(reopen ? { status: "rescore" } : {}),
        }).where(eq(schema.events.id, match.id));
        firstEvent ??= match.id; merged++;
      } else {
        const r = await db().insert(schema.events).values({
          ticker: tk, primaryItemId: it.id, itemIds: [it.id], publishers: [pub], independentPublishers: 1, hasTierA: tierA,
          earliestAt: it.publishedAt, normTitle: nt, contentHash: it.contentHash,
        }).returning({ id: schema.events.id });
        firstEvent ??= r[0].id; created++;
      }
    }
    await db().update(schema.newsItems).set({ status: "clustered", eventId: firstEvent }).where(eq(schema.newsItems.id, it.id));
    // source registry (auto-create publishers)
    if (!ensured.has(it.channel)) { await ensureSource(it.channel); ensured.add(it.channel); }
    const pkey = publisherOf(it);
    if (pkey && !ensured.has(`${it.channel}|${pkey}`)) { await ensureSource(it.channel, pkey); ensured.add(`${it.channel}|${pkey}`); }
    if (pkey) await db().update(schema.sources).set({ itemsSeen: sql`${schema.sources.itemsSeen} + 1`, lastSeenAt: it.publishedAt }).where(eq(schema.sources.key, `${it.channel}|${pkey}`));
  }
  return { created, merged, skipped, items: items.length };
}

/** P1-1: the publisher/author row under a channel, so trust can be learned per source and not only per channel.
 *  Benzinga → the author (or, when Alpaca leaves it blank, the upstream source it names, e.g. "fiscal.ai");
 *  issuer wires → the issuing company (its ticker); SEC → the filer; Finnhub → the publisher. A new row starts at
 *  its channel's trust (λ = n/(n+3) = 0) and moves only with its own outcomes. */
export function publisherOf(it: { channel: string; author: string | null; publisher: string | null; raw?: unknown; tickers?: string[] | null }) {
  if (it.channel === "benzinga") {
    if (it.author) return it.author;
    const src = String((it.raw as { source?: string } | null)?.source ?? "").trim();
    return src && src.toLowerCase() !== "benzinga" ? src : null;
  }
  if (["prnewswire", "businesswire", "globenewswire"].includes(it.channel)) return it.tickers?.[0] ? `issuer ${it.tickers[0]}` : null;
  if (it.channel === "sec_8k") return it.author || null;
  if (it.channel === "sec_13d") return it.author ? `13D filer ${it.author}` : null;
  if (it.channel === "finnhub") return it.publisher || null;
  return null;
}

// ---------------- Universe filter (R-U1…R-U4, R-U6, R-U7) ----------------
const EXCHANGES = ["NYSE", "NASDAQ", "ARCA", "AMEX", "BATS"];
const LEVERAGED = /\b(2x|3x|ultra|bear|bull|inverse|leveraged)\b/i;
const SPAC = /acquisition corp/i;

export function entityCheck(ticker: string, companyName: string, headline: string, body: string) {
  const hay = `${headline} ${(body || "").slice(0, 500)}`;
  // a bare common-word symbol ("NOW", "IT", "COST") in the text is not evidence the company is meant (R-U8)
  if (isAmbiguousTicker(ticker) ? writtenAsTicker(ticker, hay) : new RegExp(`\\b${ticker.replace(".", "\\.")}\\b`).test(hay)) return true;
  const core = companyName.replace(/\b(inc|corp|corporation|co|ltd|plc|holdings|group|class [a-c]|common stock|ordinary shares|the|company|incorporated|n\.v\.|s\.a\.|ads|american depositary shares?)\b\.?/gi, "")
    .replace(/[^A-Za-z0-9& ]/g, " ").replace(/\s+/g, " ").trim();
  if (!core) return false;
  const first = core.split(" ").find((w) => w.length >= 3) || core;
  return hay.toLowerCase().includes(core.toLowerCase()) || new RegExp(`\\b${first.replace(/[^A-Za-z0-9]/g, "")}\\b`, "i").test(hay);
}

type MarketCtx = { snap: Snapshot | undefined; bars: Bar[] };

async function universe(ev: typeof schema.events.$inferSelect, item: typeof schema.newsItems.$inferSelect, cfg: PilotConfig, mk: MarketCtx) {
  const asset = await getAsset(ev.ticker);
  if (!asset || asset.status !== "active" || !asset.tradable || !EXCHANGES.includes(asset.exchange)) return { ok: false, rule: "R-U1", detail: `not tradable on a major US exchange (${asset?.exchange ?? "unknown"})` };
  if (LEVERAGED.test(asset.name) || SPAC.test(asset.name)) return { ok: false, rule: "R-U2", detail: `excluded instrument: ${asset.name}` };
  const price = mk.snap?.price ?? null;
  if (price === null) return { ok: false, rule: "R-U3", detail: "no current price" };
  if (price < cfg.min_price) return { ok: false, rule: "R-U3", detail: `price $${price.toFixed(2)} < $${cfg.min_price}` };
  const adv = avgDollarVolume(mk.bars, 20);
  if (adv === null || adv < cfg.min_avg_dollar_volume) return { ok: false, rule: "R-U4", detail: `20-day avg $ volume ${adv ? "$" + (adv / 1e6).toFixed(1) + "M" : "n/a"} < $${(cfg.min_avg_dollar_volume / 1e6).toFixed(0)}M` };
  if (cfg.blocked_tickers.map((t) => t.toUpperCase()).includes(ev.ticker)) return { ok: false, rule: "R-U6", detail: "ticker blocked by conditions" };
  if (cfg.allowed_tickers && !cfg.allowed_tickers.map((t) => t.toUpperCase()).includes(ev.ticker)) return { ok: false, rule: "R-U6", detail: "not in the allowed-tickers list" };
  if (cfg.blocked_sources.some((s) => item.channel === s || (item.publisher || "") === s || (item.author || "") === s)) return { ok: false, rule: "R-U6", detail: "source blocked by conditions" };
  if (!ambiguousTickerOk(ev.ticker, { channel: item.channel, text: `${item.headline} ${item.bodyText || ""}`, companyName: asset.name })) return { ok: false, rule: "R-U8", detail: `ambiguous_ticker: "${ev.ticker}" is a short or common-word symbol and is not written as a ticker, tagged by the feed, or named as the company` };
  if (!entityCheck(ev.ticker, asset.name, item.headline, item.bodyText || "")) return { ok: false, rule: "R-U7", detail: `${ev.ticker} / ${asset.name} not named in the headline or first paragraph` };
  return { ok: true as const, asset, price, adv };
}

// ---------------- Read (AI with rules fallback) ----------------
async function readEvent(ev: typeof schema.events.$inferSelect, item: typeof schema.newsItems.$inferSelect, useAi: boolean) {
  const raw = (item.raw || {}) as { items?: string[] };
  const text = `${item.headline}. ${item.bodyText || ""}`;
  const injection = INJECTION_RE.test(text);
  const candidates = [ev.ticker, ...item.tickers.filter((t) => t !== ev.ticker)];
  if (useAi) {
    const r = await generateJson({
      purpose: "event_read", promptVersion: EVENT_READER_V, system: EVENT_READER_SYSTEM,
      user: eventReaderUser({ headline: item.headline, body: item.bodyText || "", tickers: candidates, channel: item.channel, publisher: item.publisher }),
      schema: EventReadSchema,
    });
    if (r.ok) {
      const d = r.data;
      const verified = quoteFound(d.key_quote, text);
      const tickerOk = !d.primary_ticker || candidates.includes(d.primary_ticker.toUpperCase());
      await db().insert(schema.eventReads).values({ eventId: ev.id, mode: "ai", pass: "first", model: MODEL_ID, json: d, quoteVerified: verified, confidence: d.confidence, injectionFlag: injection || !!d.injection_detected, costUsd: r.cost });
      if (!verified) return { read: null, mode: "ai" as const, reject: { rule: "R-S3", detail: "quote_not_found — AI quote is not in the source text" }, injection };
      if (!tickerOk || (d.primary_ticker && d.primary_ticker.toUpperCase() !== ev.ticker)) return { read: null, mode: "ai" as const, reject: { rule: "R-U7", detail: `news is mainly about ${d.primary_ticker}, not ${ev.ticker}` }, injection };
      return { read: d as EventRead, mode: "ai" as const, injection };
    }
    await db().insert(schema.eventReads).values({ eventId: ev.id, mode: "ai", pass: "first", error: r.error, costUsd: r.cost });
  }
  const rr = rulesRead({ channel: item.channel, headline: item.headline, body: item.bodyText || "", tickers: candidates, items: raw.items });
  const verified = quoteFound(rr.key_quote, text);
  await db().insert(schema.eventReads).values({ eventId: ev.id, mode: "rules", pass: "first", json: rr, quoteVerified: verified, confidence: rr.confidence, injectionFlag: injection });
  return { read: rr, mode: "rules" as const, injection };
}

async function secondOpinion(ev: typeof schema.events.$inferSelect, item: typeof schema.newsItems.$inferSelect, first: EventRead) {
  const candidates = [ev.ticker, ...item.tickers.filter((t) => t !== ev.ticker)];
  const r = await generateJson({
    purpose: "second_opinion", promptVersion: SECOND_OPINION_V, system: SECOND_OPINION_SYSTEM, temperature: 0,
    user: eventReaderUser({ headline: item.headline, body: item.bodyText || "", tickers: candidates, channel: item.channel, publisher: item.publisher }),
    schema: EventReadSchema,
  });
  if (!r.ok) return { available: false as const };
  const d = r.data;
  await db().insert(schema.eventReads).values({ eventId: ev.id, mode: "ai", pass: "second", json: d, quoteVerified: quoteFound(d.key_quote, `${item.headline}. ${item.bodyText}`), confidence: d.confidence, costUsd: r.cost });
  const agree = d.direction === first.direction && family(d.event_type) === family(first.event_type) && Math.abs(d.materiality - first.materiality) <= 1;
  return { available: true as const, agree, read: d };
}

// ---------------- Main: produce signals ----------------
export type SignalCtx = { cfg: PilotConfig; configVersion: number; flags: Record<string, boolean>; cal: CalDay[]; heldTickers: Set<string> };

export async function produceSignals(ctx: SignalCtx, maxReads = 20, budgetMs = 20000) {
  const deadline = Date.now() + budgetMs;
  const evs = await db().select().from(schema.events).where(inArray(schema.events.status, ["new", "rescore"])).orderBy(asc(schema.events.earliestAt)).limit(60);
  if (!evs.length) return { processed: 0, signals: 0 };
  const items = await db().select().from(schema.newsItems).where(inArray(schema.newsItems.id, evs.map((e) => e.primaryItemId)));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const tickers = [...new Set(evs.map((e) => e.ticker))];
  let snaps: Record<string, Snapshot> = {}; let bars: Record<string, Bar[]> = {};
  try { snaps = await snapshots([...tickers, "SPY"]); } catch { /* handled per event */ }
  try { bars = await dailyBars(tickers, 25); } catch { /* handled per event */ }
  const macro = await latestMacro();
  const useAi = ctx.flags.ai_enabled && ctx.cfg.ai_enabled;
  let reads = 0, signals = 0;

  for (const ev of evs) {
    if (Date.now() > deadline) break; // unprocessed events stay "new" for the next tick
    const item = itemById.get(ev.primaryItemId);
    if (!item) { await setEvent(ev.id, "skipped", "primary item missing"); continue; }
    const mk = { snap: snaps[ev.ticker], bars: bars[ev.ticker] || [] };
    const isHeld = ctx.heldTickers.has(ev.ticker);

    // Universe filter BEFORE spending on AI (held tickers always read, for adverse-news exits).
    const u = await universe(ev, item, ctx.cfg, mk);
    if (!u.ok && !isHeld) {
      await recordSignal(ev, null, null, "rejected", u.rule, u.detail, ctx, { price: mk.snap?.price ?? null });
      await setEvent(ev.id, "skipped", `${u.rule}: ${u.detail}`); continue;
    }
    if (reads >= maxReads) break;
    reads++;
    const r = await readEvent(ev, item, useAi);
    if (!r.read) {
      await recordSignal(ev, null, null, "rejected", r.reject!.rule, r.reject!.detail, ctx, {});
      await setEvent(ev.id, "skipped", `${r.reject!.rule}: ${r.reject!.detail}`); continue;
    }
    const read = r.read;
    await db().update(schema.events).set({ eventType: read.event_type, direction: read.direction, isNew: read.is_new_information }).where(eq(schema.events.id, ev.id));

    // Negative news → drives R-X4 exits; never opens a trade.
    if (read.direction === "negative") {
      if (isHeld) {
        const pubKey = publisherOf(item);
        const src = pubKey ? await ensureSource(item.channel, pubKey) : await ensureSource(item.channel);
        if (src.status !== "red_flag") await kvSet(`adverse:${ev.ticker}`, { eventId: ev.id, at: new Date().toISOString(), headline: item.headline, url: item.url, type: read.event_type });
      }
      await recordSignal(ev, read, null, "negative", null, `negative news (${read.event_type}) — long-only: never opens a trade${isHeld ? "; held → R-X4 exit" : ""}`, ctx, {});
      await setEvent(ev.id, "scored", null); continue;
    }
    if (!u.ok || !("asset" in u) || !u.asset) { await setEvent(ev.id, "skipped", `${u.rule}: ${u.detail}`); continue; }
    if (read.direction !== "positive" || !(POSITIVE_TYPES as readonly string[]).includes(read.event_type)) {
      await recordSignal(ev, read, null, "rejected", "R-S0", `not a positive catalyst (${read.event_type}, ${read.direction})`, ctx, {});
      await setEvent(ev.id, "scored", null); continue;
    }
    if (ctx.cfg.blocked_event_types.includes(read.event_type)) {
      await recordSignal(ev, read, null, "rejected", "R-U6", `event type ${read.event_type} blocked by conditions`, ctx, {});
      await setEvent(ev.id, "scored", null); continue;
    }
    // R-S5 novelty
    if (!read.is_new_information) {
      const prior = await db().select({ id: schema.events.id }).from(schema.events).where(and(eq(schema.events.ticker, ev.ticker), eq(schema.events.eventType, read.event_type),
        gte(schema.events.createdAt, new Date(Date.now() - 7 * 86400_000)), sql`${schema.events.id} <> ${ev.id}`)).limit(1);
      await recordSignal(ev, read, null, "rejected", "R-S5", prior.length ? "not new — same ticker and event type in the last 7 days" : "not new information (recap)", ctx, {});
      await setEvent(ev.id, "scored", null); continue;
    }

    // ---- context ----
    const pubKey = publisherOf(item);
    const chan = await ensureSource(item.channel);
    const pub = pubKey ? await ensureSource(item.channel, pubKey) : null;
    const primarySrc = pub ?? chan;
    const trust = effectiveTrust(pub, chan);
    const stats = await db().select().from(schema.eventTypeStats).where(eq(schema.eventTypeStats.type, read.event_type)).limit(1);
    const eventWeight = stats[0]?.calibratedWeight ?? DEFAULT_WEIGHTS[read.event_type] ?? 0.3;
    const snap = mk.snap;
    const movePct = snap?.price && snap.prevClose ? (snap.price / snap.prevClose - 1) * 100 : null;
    const day = calDay(ctx.cal, etDate());
    const nowMin = etMinutes();
    let relVol: number | null = null;
    if (day && snap?.dayVolume && snap.prevDayVolume) {
      const elapsed = Math.max(0.1, Math.min(1, (nowMin - 570) / 390));
      if (nowMin > 575) relVol = snap.dayVolume / elapsed / snap.prevDayVolume;
    }
    const prevCloseAt = prevCloseTime(ctx.cal);
    const ageMin = minutesAgo(ev.earliestAt);
    let contradiction = false; let surpriseNote: string | null = null;
    if (read.event_type === "earnings_beat") {
      const s = await earningsSurprise(ev.ticker);
      const latest = s?.[0];
      if (latest && Date.now() - new Date(latest.period).getTime() < 120 * 86400_000 && latest.surprisePercent < -2) {
        contradiction = true; surpriseNote = `text claims a beat; Finnhub surprise for ${latest.period}: ${latest.surprisePercent.toFixed(1)}% (actual ${latest.actual} vs est ${latest.estimate})`;
      }
    }
    const riskOff = !!macro?.riskOff;
    const corr = await corroborate(ev, read, item.headline).catch(() => ({ independentPublishers: ev.independentPublishers, hasTierA: !!ev.hasTierA, matched: [] as string[] }));
    if (corr.independentPublishers > ev.independentPublishers || corr.hasTierA !== !!ev.hasTierA) {
      await db().update(schema.events).set({ independentPublishers: corr.independentPublishers, hasTierA: corr.hasTierA }).where(eq(schema.events.id, ev.id));
    }
    // Optional insider part (flag insider_feed_enabled): an open-market Form 4 purchase on this ticker in the last 14 days.
    let insiderBuy = false;
    if (ctx.flags.insider_feed_enabled) {
      const f4 = await db().select({ id: schema.newsItems.id }).from(schema.newsItems)
        .where(and(eq(schema.newsItems.channel, "sec_form4"), sql`${schema.newsItems.tickers} @> ARRAY[${ev.ticker}]::text[]`, gte(schema.newsItems.publishedAt, new Date(Date.now() - 14 * 86400_000))))
        .limit(1).catch(() => []);
      insiderBuy = f4.length > 0;
    }
    const parts = scoreSignal({
      trust, eventWeight, materiality: read.materiality, hasTierA: corr.hasTierA, independentPublishers: corr.independentPublishers,
      insiderBuy, movePct, relVol, attentionSpike: false, ageMinutes: ageMin, sincePrevClose: prevCloseAt ? new Date(ev.earliestAt) > prevCloseAt : false,
      isRumour: read.is_rumour, riskOff, earningsContradiction: contradiction,
      feeds: { insider: !!ctx.flags.insider_feed_enabled, attention: !!ctx.flags.attention_feed_enabled },
    });
    if (surpriseNote) parts.notes.push(surpriseNote);
    // ---- Adversarial Bull vs Bear debate (score ≥ 60 only) ----
    // It can only nudge the score within [−8, +8]. Every hard gate (R-01…R-17, R-S*, R-U*) still runs on its own
    // afterwards — a red-flagged source stays rejected, downgrades still apply, and books.ts re-checks all risk gates.
    let debateInfo: { id: number | null; verdict: string; delta: number; mode: string; baseScore: number } | null = null;
    if (parts.total >= DEBATE_MIN_SCORE && primarySrc.status !== "red_flag") {
      try {
        // SEC XBRL financials (cached 24 h, 6 s budget) give the debate the company's size; null on any failure.
        const [fin, val] = useAi ? await Promise.all([fundamentals(ev.ticker).catch(() => null), fmpContext(ev.ticker).catch(() => null)]) : [null, null];
        const d = await runAdversarialDebate({
          ticker: ev.ticker, company: u.asset.name, headline: item.headline, quote: read.key_quote ?? item.headline,
          eventType: read.event_type, sourceKey: primarySrc.key, sourceTrust: trust, baseScore: parts.total,
          priceChangePct: movePct, vix: macro?.vix ?? null, aiEnabled: useAi,
          valuation: val ? { peTTM: val.peTTM, netMarginTTM: val.netMarginTTM, debtToEquityTTM: val.debtToEquityTTM, lastEps: val.lastEps } : null,
          fundamentals: fin ? { asOf: fin.asOf, revenue: fin.revenue, netIncome: fin.netIncome, cash: fin.cash, longTermDebt: fin.longTermDebt } : null,
        });
        const delta = boundedDelta(d.debate.synthesis.confidenceDelta);
        const baseScore = parts.total;
        parts.baseTotal = baseScore;
        parts.debateDelta = delta;
        parts.total = Math.round(Math.max(0, Math.min(100, baseScore + delta)) * 100) / 100;
        parts.notes.push(`debate ${d.debate.synthesis.verdict} (${d.mode}): ${delta >= 0 ? "+" : ""}${delta} → ${parts.total.toFixed(1)}`);
        debateInfo = { id: d.debateId, verdict: d.debate.synthesis.verdict, delta, mode: d.mode, baseScore };
      } catch { /* debate is advisory — never blocks scoring */ }
    }
    let band: Band = bandFor(parts.total, ctx.cfg.entry_threshold_full, ctx.cfg.entry_threshold_half);
    const downgrades: string[] = [];
    let second: Awaited<ReturnType<typeof secondOpinion>> | null = null;
    if (band === "full") {
      if (primarySrc.status === "probation") downgrades.push("source on probation");
      if (!corr.hasTierA && corr.independentPublishers < 2) downgrades.push("R-S1 single Tier B/C source, no corroboration");
      if (read.is_rumour) downgrades.push("rumour");
      if (riskOff) downgrades.push("risk-off regime");
      if (useAi && ctx.cfg.second_opinion_enabled && ctx.flags.second_opinion_enabled && r.mode === "ai") {
        second = await secondOpinion(ev, item, read);
        if (second.available && !second.agree) downgrades.push("second opinion disagrees");
      }
      band = bandAfterDowngrades(band, downgrades);
    }
    const sector = sectorOf((await profile(ev.ticker))?.finnhubIndustry);
    const hp = horizonFor(read.event_type, await calibrationRow(read.event_type)); // R-X9: data beats default; AI never decides
    const hq = read.horizon_quote ?? null;
    const context = {
      price: snap?.price ?? null, ask: snap?.ask ?? null, bid: snap?.bid ?? null, prevClose: snap?.prevClose ?? null, movePct, relVol,
      atr: atr14(mk.bars), adv: u.adv, company: u.asset.name, sector, sectorEtf: sectorEtf(sector),
      trust, trustSource: primarySrc.key, sourceStatus: primarySrc.status, channelTrust: mean(chan),
      eventWeight, readMode: r.mode, injection: r.injection, downgrades, riskOff, vix: macro?.vix ?? null,
      second: second?.available ? { agree: second.agree, read: second.read } : null,
      read, url: item.url, headline: item.headline, publishedAt: ev.earliestAt, channel: item.channel, publisher: item.publisher, author: item.author,
      ageMin, spy: snaps.SPY?.price ?? null, corroboratedBy: corr.matched, independentPublishers: corr.independentPublishers, hasTierA: corr.hasTierA,
      materiality: read.materiality, rulesVersion: 2,
      horizon: hp.horizon, horizonBasis: hp.basis,
      debate: debateInfo,
      horizonAi: read.horizon_suggestion ? { suggestion: read.horizon_suggestion, quote: hq, verified: !!hq && quoteFound(hq, `${item.headline}. ${item.bodyText || ""}`) } : null,
    };
    if (primarySrc.status === "red_flag") {
      const sid = await recordSignal(ev, read, parts, "rejected", "R-S6", "primary source is red-flagged — it can only corroborate; shadow-tracked", ctx, context, band, true);
      await shadowTrack(sid, ev.ticker, "red_flag", primarySrc.key, snap?.price ?? null, parts.total, ctx);
      await setEvent(ev.id, "scored", null); signals++; continue;
    }
    if (band === "none") {
      const gap = biggestGap(parts, ctx.cfg.entry_threshold_half);
      const near = parts.total >= ctx.cfg.entry_threshold_half - NEAR_MISS_BAND;
      const sid = await recordSignal(ev, read, parts, near ? "near_miss" : "rejected", near ? "SCORE" : "SCORE_LOW", `score ${parts.total.toFixed(1)} < ${ctx.cfg.entry_threshold_half}; needed ${gap.need} more points — biggest gap: ${gap.component}`, ctx, context, band, near);
      if (debateInfo?.id) await linkDebate({ debateId: debateInfo.id, signalId: sid });
      if (near) await shadowTrack(sid, ev.ticker, "near_miss", primarySrc.key, snap?.price ?? null, parts.total, ctx);
      await setEvent(ev.id, "scored", null); signals++; continue;
    }
    const candId = await recordSignal(ev, read, parts, "candidate", null, null, ctx, context, band);
    if (debateInfo?.id) await linkDebate({ debateId: debateInfo.id, signalId: candId });
    await setEvent(ev.id, "scored", null); signals++;
  }
  return { processed: reads, signals };
}

function prevCloseTime(cal: CalDay[]) {
  const today = etDate();
  const prev = [...cal].reverse().find((c) => c.date < today);
  if (!prev) return null;
  return etToUtc(prev.date, prev.close);
}

async function setEvent(id: number, status: string, reason: string | null) {
  await db().update(schema.events).set({ status, skipReason: reason }).where(eq(schema.events.id, id));
}

async function recordSignal(ev: typeof schema.events.$inferSelect, read: EventRead | null, parts: ReturnType<typeof scoreSignal> | null,
  decision: string, rule: string | null, detail: string | null, ctx: SignalCtx, context: object, band: Band | null = null, shadow = false) {
  const r = await db().insert(schema.signals).values({
    eventId: ev.id, ticker: ev.ticker, score: parts?.total ?? null, components: parts ?? null, band: band ?? (parts ? "none" : null),
    decision, rejectRule: rule, rejectDetail: detail, shadow, configVersion: ctx.configVersion, context: { ...context, read },
  }).returning({ id: schema.signals.id });
  return r[0].id;
}

async function shadowTrack(signalId: number, ticker: string, kind: string, sourceKey: string, price: number | null, score: number, ctx: SignalCtx) {
  if (!ctx.flags.shadow_enabled || !price) return;
  await db().insert(schema.shadows).values({ signalId, ticker, kind, sourceKey, date: etDate(), entryAt: new Date(), entryPrice: price, score });
}

export async function recentCandidates(sinceMinutes = 90) {
  return db().select().from(schema.signals).where(and(eq(schema.signals.decision, "candidate"), gte(schema.signals.at, new Date(Date.now() - sinceMinutes * 60000)))).orderBy(desc(schema.signals.score));
}

export { kvGet };

/** Latest calibration replay row for an event type (cached 10 min). */
let _cal: { at: number; rows: CalRow[] } | null = null;
export async function calibrationRow(type: string): Promise<CalRow | null> {
  if (!_cal || Date.now() - _cal.at > 600_000) {
    const r = (await db().select().from(schema.calibrationRuns).orderBy(desc(schema.calibrationRuns.ranAt)).limit(1))[0];
    _cal = { at: Date.now(), rows: (((r?.results as { rows?: CalRow[] }) ?? {}).rows ?? []) };
  }
  return _cal.rows.find((x) => x.type === type) ?? null;
}
