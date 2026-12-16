// Reason (§6.4) and lesson (§6.5) writers. AI phrases; numbers come from code; post-check or template.
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { generateText, numbersGrounded } from "../ai/client";
import { REASON_SYSTEM, LESSON_SYSTEM } from "../ai/prompts";
import { EVENT_LABEL } from "../rules/read";
import { fmtEt } from "../time";
import { entryReason, reasonGate } from "../rules/reason";

export function reasonFacts(t: typeof schema.trades.$inferSelect, sig: typeof schema.signals.$inferSelect | null) {
  const comp = (sig?.components || {}) as { trust?: number; event?: number; corroboration?: number; confirmation?: number; freshness?: number; penalties?: number };
  const ctx = (sig?.context || {}) as { read?: { event_type?: string; materiality?: number }; publisher?: string; channel?: string; movePct?: number | null };
  const et = ctx.read?.event_type ? EVENT_LABEL[ctx.read.event_type] ?? ctx.read.event_type : "news event";
  return [
    `Ticker: ${t.ticker} (${t.company ?? ""})`,
    `Event: ${et}, materiality ${ctx.read?.materiality ?? "n/a"} of 5`,
    `Headline: ${t.newsHeadline}`,
    `Source: ${t.sourceKey} with trust ${(t.trustAtEntry ?? 0).toFixed(2)}`,
    `Quote: "${t.newsQuote ?? ""}"`,
    `Score: ${(t.score ?? 0).toFixed(1)} of 100 (trust ${comp.trust ?? 0}, event ${comp.event ?? 0}, corroboration ${comp.corroboration ?? 0}, confirmation ${comp.confirmation ?? 0}, freshness ${comp.freshness ?? 0}, penalties ${comp.penalties ?? 0})`,
    `Band: ${t.band} size ${(t.sizePct ?? 0).toFixed(2)}% of portfolio`,
    `Stop: ${(t.stopPct ?? 0).toFixed(2)}% below entry; target ${((t.stopPct ?? 0) * 2).toFixed(2)}% above; must sell by ${fmtEt(t.sellBy)}`,
  ].join("\n");
}

export function templateReason(t: typeof schema.trades.$inferSelect) {
  return entryReason({ ticker: t.ticker, headline: t.newsHeadline, source: t.sourceKey, score: t.score, band: t.band ?? "half", sizePct: t.sizePct ?? 0, stopPct: t.stopPct ?? 0, sellBy: fmtEt(t.sellBy), horizon: t.horizon, url: t.newsUrl, quote: t.newsQuote });
}
export async function writeReason(tradeId: string) {
  const t = (await db().select().from(schema.trades).where(eq(schema.trades.id, tradeId)))[0];
  if (!t || t.reasonMode === "ai") return; // the pre-entry reason (R-17) is kept unless the AI version passes the same gate
  const sig = t.signalId ? (await db().select().from(schema.signals).where(eq(schema.signals.id, t.signalId)))[0] : null;
  const facts = reasonFacts(t, sig);
  const r = await generateText("reason_writer", REASON_SYSTEM, facts);
  const aiText = r.ok && r.text ? `${r.text.trim()} Evidence: "${(t.newsQuote ?? "").trim()}" — ${t.newsUrl ?? ""}` : "";
  const ok = !!aiText && numbersGrounded(r.text!, facts) && !reasonGate(aiText, t.newsUrl, t.newsQuote);
  if (ok) await db().update(schema.trades).set({ reasonText: aiText, reasonMode: "ai" }).where(eq(schema.trades.id, tradeId));
  else if (!t.reasonText) await db().update(schema.trades).set({ reasonText: templateReason(t), reasonMode: "template" }).where(eq(schema.trades.id, tradeId));
}

export async function writeLesson(tradeId: string, trustLine: string) {
  const t = (await db().select().from(schema.trades).where(eq(schema.trades.id, tradeId)))[0];
  if (!t) return;
  const facts = [
    `Ticker ${t.ticker}; return ${(t.pnlPct ?? 0).toFixed(2)}%; benchmark ${t.sectorEtf && t.sectorReturn !== null ? `${t.sectorEtf} ${(t.sectorReturn ?? 0).toFixed(2)}%` : `SPY ${(t.spyReturn ?? 0).toFixed(2)}%`}`,
    `Excess ${(t.excess ?? 0).toFixed(2)}%; verdict ${t.verdict}; exit rule ${t.exitRule}`,
    `Source ${t.sourceKey}; ${trustLine}`,
  ].join("\n");
  const r = await generateText("lesson_writer", LESSON_SYSTEM, facts);
  const ok = r.ok && r.text && numbersGrounded(r.text, facts);
  const tmpl = `${t.ticker} returned ${(t.pnlPct ?? 0).toFixed(2)}% against a benchmark move, an excess of ${(t.excess ?? 0).toFixed(2)}% (${t.verdict}). ${trustLine}.`;
  await db().update(schema.trades).set({ lessonText: ok ? r.text : tmpl }).where(eq(schema.trades.id, tradeId));
}
