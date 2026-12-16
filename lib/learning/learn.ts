// §9c: on every close, once per signal, update source + event-type trust. Shadows update red-flagged sources at w=0.5.
import { and, eq, inArray, lte } from "drizzle-orm";
import { db, schema } from "../db/client";
import { forget, isWrong, noiseWeight, outcomeScore, statusFor, updateBeta } from "./trust";
import { publisherOf } from "../pipeline/signals";
import { writeLesson } from "../pipeline/writers";
import { snapshots } from "../alpaca/data";
import { closeMinus, sellByFor, type CalDay } from "../calendar";
import { etDate } from "../time";
import { safeAudit } from "../audit/ledger";

type Src = typeof schema.sources.$inferSelect;

async function applyTo(src: Src, s: number, w: number, ref: { tradeId?: string; shadowId?: number }) {
  const before = src.a / (src.a + src.b);
  const f = forget(src.a, src.b, src.priorA, src.priorB, src.n); // old results fade 3% per trade (n ≥ 3)
  const { a, b } = updateBeta(f.a, f.b, s, w); // losses count 1.25×
  const n = src.n + w;
  const wrong = isWrong(s);
  const consecutiveWrong = wrong ? src.consecutiveWrong + 1 : 0;
  const after = a / (a + b);
  const status = statusFor(after, n, consecutiveWrong);
  await db().update(schema.sources).set({ a, b, n, consecutiveWrong, status, wins: src.wins + (s >= 0.5 ? 1 : 0), losses: src.losses + (s < 0.5 ? 1 : 0) }).where(eq(schema.sources.id, src.id));
  await db().insert(schema.sourceTrustHistory).values({ sourceId: src.id, sourceKey: src.key, tradeId: ref.tradeId ?? null, shadowId: ref.shadowId ?? null, before, after, s, weight: w, statusBefore: src.status, statusAfter: status });
  await safeAudit({
    actor: "learning", eventType: "source_trust_update", entityType: "source", entityId: src.key,
    severity: status !== src.status && (status === "red_flag" || status === "probation") ? "WARN" : "INFO",
    summary: `${src.key} trust ${before.toFixed(3)} → ${after.toFixed(3)}${status !== src.status ? ` (${src.status} → ${status})` : ""} from ${ref.tradeId ?? `shadow #${ref.shadowId}`}`,
    payload: { sourceId: src.id, before, after, s, weight: w, n, statusBefore: src.status, statusAfter: status, tradeId: ref.tradeId ?? null, shadowId: ref.shadowId ?? null },
  });
  return { key: src.key, before, after, statusBefore: src.status, statusAfter: status };
}

export async function learnFromClosedTrades() {
  const closed = await db().select().from(schema.trades).where(and(eq(schema.trades.status, "closed"), eq(schema.trades.learned, false)));
  const changes: string[] = [];
  for (const t of closed) {
    // once per signal: if another book's trade on the same signal already taught us, skip
    const sibling = t.signalId ? await db().select({ id: schema.trades.id }).from(schema.trades).where(and(eq(schema.trades.signalId, t.signalId), eq(schema.trades.learned, true))).limit(1) : [];
    if (sibling.length) { await db().update(schema.trades).set({ learned: true, lessonText: "Learning already applied from the other book's trade on the same signal (no double counting)." }).where(eq(schema.trades.id, t.id)); continue; }
    const excess = t.excess ?? 0;
    const s = outcomeScore(excess);
    const w0 = noiseWeight(excess);
    const lines: string[] = [];
    const ev = t.eventId ? (await db().select().from(schema.events).where(eq(schema.events.id, t.eventId)))[0] : null;
    const items = ev ? await db().select().from(schema.newsItems).where(inArray(schema.newsItems.id, ev.itemIds)) : [];
    const primary = items.find((i) => i.id === ev?.primaryItemId);
    const touched = new Set<string>();
    // primary: publisher (if any) and channel, w = 1
    if (primary) {
      const keys = [primary.channel, publisherOf(primary) ? `${primary.channel}|${publisherOf(primary)}` : null].filter(Boolean) as string[];
      for (const k of keys) {
        const src = (await db().select().from(schema.sources).where(eq(schema.sources.key, k)))[0];
        if (src && !touched.has(k)) { touched.add(k); const r = await applyTo(src, s, 1 * w0, { tradeId: t.id }); lines.push(`${k} ${r.before.toFixed(2)} → ${r.after.toFixed(2)}${r.statusAfter !== r.statusBefore ? ` (${r.statusBefore} → ${r.statusAfter})` : ""}`); }
      }
    }
    // corroborators: w = 0.5
    for (const it of items.filter((i) => i.id !== primary?.id)) {
      const k = publisherOf(it) ? `${it.channel}|${publisherOf(it)}` : it.channel;
      if (touched.has(k)) continue;
      const src = (await db().select().from(schema.sources).where(eq(schema.sources.key, k)))[0];
      if (src) { touched.add(k); const r = await applyTo(src, s, 0.5 * w0, { tradeId: t.id }); lines.push(`${k} ${r.before.toFixed(2)} → ${r.after.toFixed(2)} (corroborator)`); }
    }
    // event type, w = 1
    if (ev?.eventType) {
      const st = (await db().select().from(schema.eventTypeStats).where(eq(schema.eventTypeStats.type, ev.eventType)))[0];
      if (st) { const u = updateBeta(st.a, st.b, s, w0); await db().update(schema.eventTypeStats).set({ a: u.a, b: u.b, n: st.n + w0 }).where(eq(schema.eventTypeStats.type, ev.eventType)); }
    }
    await db().update(schema.trades).set({ learned: true, sScore: s }).where(eq(schema.trades.id, t.id));
    const trustLine = lines.length ? `Trust: ${lines.join("; ")}` : "No source trust change";
    changes.push(`${t.id}: ${trustLine}`);
    writeLesson(t.id, trustLine).catch(() => {});
  }
  return changes;
}

/** Shadow positions: mark-to-market and close by the same time-stop; red-flag shadows teach at w=0.5. */
export async function updateShadows(cal: CalDay[], maxHold: number) {
  const open = await db().select().from(schema.shadows).where(eq(schema.shadows.status, "open"));
  if (!open.length) return 0;
  const snaps = await snapshots([...new Set(open.map((s) => s.ticker)), "SPY"]).catch(() => ({} as Record<string, { price: number | null }>));
  let closed = 0;
  for (const sh of open) {
    if (!sh.entryAt || !sh.entryPrice) continue;
    if (!sh.spyEntry && snaps.SPY?.price) await db().update(schema.shadows).set({ spyEntry: snaps.SPY.price }).where(eq(schema.shadows.id, sh.id));
    const sb = sh.sellBy ?? sellByFor(cal, etDate(sh.entryAt), maxHold, "2099-12-31").at;
    if (!sh.sellBy) await db().update(schema.shadows).set({ sellBy: sb }).where(eq(schema.shadows.id, sh.id));
    const px = snaps[sh.ticker]?.price;
    if (!px) continue;
    const ret = (px / sh.entryPrice - 1) * 100;
    if (Date.now() >= new Date(sb).getTime()) {
      const spyRet = sh.spyEntry && snaps.SPY?.price ? (snaps.SPY.price / sh.spyEntry - 1) * 100 : 0;
      const excess = ret - spyRet;
      await db().update(schema.shadows).set({ status: "closed", exitAt: new Date(), exitPrice: px, returnPct: +ret.toFixed(3), spyExit: snaps.SPY?.price ?? null, excess: +excess.toFixed(3) }).where(eq(schema.shadows.id, sh.id));
      if (sh.kind === "red_flag" && sh.sourceKey && !sh.learned) {
        const src = (await db().select().from(schema.sources).where(eq(schema.sources.key, sh.sourceKey)))[0];
        if (src) await applyTo(src, outcomeScore(excess), 0.5, { shadowId: sh.id });
        await db().update(schema.shadows).set({ learned: true }).where(eq(schema.shadows.id, sh.id));
      }
      closed++;
    } else {
      await db().update(schema.shadows).set({ returnPct: +ret.toFixed(3) }).where(eq(schema.shadows.id, sh.id));
    }
  }
  return closed;
}
void lte; void closeMinus;
