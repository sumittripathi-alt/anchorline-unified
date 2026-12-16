import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { ExternalLink, Quote } from "lucide-react";
import { db, schema } from "@/lib/db/client";
import { Card, Chip, TrustBar, TickerMark, AiLabel, A, Stat } from "@/components/ui";
import { usd, usdSigned, pct, pctSigned } from "@/lib/fmt";
import { fmtIst, fmtEt } from "@/lib/time";
import { EVENT_LABEL } from "@/lib/rules/read";
import { STATUS_ICON, STATUS_LABEL } from "@/lib/learning/trust";

export const dynamic = "force-dynamic";

const GATES: [string, string][] = [
  ["R-01", "Paper-only guard (base URL is paper-api)"], ["R-02", "Account verified: margin ×1, no shorting"], ["R-03", "Cash after order ≥ cash floor"],
  ["R-04", "Post-trade weight ≤ entry cap (limit − 1%)"], ["R-05", "Open positions < max"], ["R-06", "One position per ticker"], ["R-07", "Daily loss halt not hit"],
  ["R-08", "Drawdown halt not hit"], ["R-09", "Inside the entry window"], ["R-10", "Time-stop fits inside the book"], ["R-11", "Trading not paused by conditions"],
  ["R-12", "News link resolves"], ["R-13", "Not halted (halt feed / stale-quote proxy)"], ["R-14", "No earnings before sell-by"], ["R-15", "Regime check (risk-off halves size)"],
  ["R-U5", "No same-ticker trade in 24 h"], ["R-U6", "Sector/ticker allowed by conditions"],
];

type Parts = { trust: number; event: number; corroboration: number; confirmation: number; freshness: number; penalties: number; total: number; raw?: number; maxAvailable?: number; rescaled?: boolean; notes: string[] };

export default async function TradePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = (await db().select().from(schema.trades).where(eq(schema.trades.id, id.toUpperCase())))[0];
  if (!t) notFound();
  const [sig, ev, orders, hist] = await Promise.all([
    t.signalId ? db().select().from(schema.signals).where(eq(schema.signals.id, t.signalId)).then((r) => r[0]) : null,
    t.eventId ? db().select().from(schema.events).where(eq(schema.events.id, t.eventId)).then((r) => r[0]) : null,
    db().select().from(schema.orders).where(eq(schema.orders.tradeId, t.id)).orderBy(asc(schema.orders.submittedAt)),
    db().select().from(schema.sourceTrustHistory).where(eq(schema.sourceTrustHistory.tradeId, t.id)),
  ]);
  const items = ev?.itemIds?.length ? await db().select().from(schema.newsItems).where(eq(schema.newsItems.id, ev.primaryItemId)) : [];
  const corro = ev ? (await db().select({ id: schema.newsItems.id, url: schema.newsItems.url, headline: schema.newsItems.headline, publisher: schema.newsItems.publisher, channel: schema.newsItems.channel }).from(schema.newsItems).where(inArray(schema.newsItems.id, ev.itemIds.length ? ev.itemIds : ["-"]))).filter((n) => n.id !== ev.primaryItemId) : [];
  const parts = (sig?.components ?? null) as Parts | null;
  const ctx = (sig?.context ?? {}) as Record<string, unknown> & { read?: Record<string, unknown>; downgrades?: string[] };
  const read = ctx.read ?? {};
  const notes = (t.notes ?? {}) as Record<string, unknown>;
  const src = t.sourceKey ? (await db().select().from(schema.sources).where(eq(schema.sources.key, t.sourceKey)))[0] : null;
  const benchmark = t.sectorEtf && t.sectorEtf !== "SPY" ? t.sectorEtf : "SPY";
  const rows: [string, number][] = parts ? [["Source trust", parts.trust], ["Event type × materiality", parts.event], ["Corroboration", parts.corroboration], ["Price/volume confirmation", parts.confirmation], ["Freshness", parts.freshness], ["Penalties", parts.penalties]] : [];
  const maxes = [25, 25, 15, 20, 15, 0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <TickerMark ticker={t.ticker} />
          <div>
            <div className="text-[13px] text-muted"><Link href="/trades" className="hover:underline">Trades</Link> / {t.bookId === "P" ? "Pilot" : "Practice"}</div>
            <h1 className="text-[24px] font-semibold leading-[30px] md:text-[28px] md:leading-[34px]">{t.id} · {t.ticker}</h1>
            <div className="text-[13px] text-muted">{t.company} · {t.sector ?? "sector n/a"} · conditions v{t.configVersion} · <code className="text-[12px]">{t.entryClientId}</code></div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Chip tone={t.status === "closed" ? undefined : "lime"}>{t.status.replace("_", " ")}</Chip>
          {t.verdict && <Chip tone={(t.excess ?? 0) > 0 ? "good" : "bad"}>{t.verdict}</Chip>}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Evidence" sub="What the system read — kept separate from anything AI wrote">
          <div className="space-y-3 text-[14px]">
            <a href={t.newsUrl ?? "#"} target="_blank" rel="noopener noreferrer" className="display block text-[19px] font-semibold leading-snug hover:underline">{t.newsHeadline} <ExternalLink size={14} className="inline" /></a>
            <div className="flex flex-wrap gap-2 text-[12.5px] text-muted">
              <span>{String(ctx.channel ?? items[0]?.channel ?? "")}{ctx.publisher ? ` · ${String(ctx.publisher)}` : ""}</span>
              <span>published {fmtIst(t.newsPublishedAt)} ({fmtEt(t.newsPublishedAt)})</span>
              {EVENT_LABEL[ev?.eventType ?? ""] && <Chip>{EVENT_LABEL[ev!.eventType!]}</Chip>}
            </div>
            {t.newsQuote && (
              <blockquote className="rounded-lg border border-line bg-card2 p-4 text-[13.5px] leading-relaxed">
                <Quote size={14} className="mb-1 text-muted" />“{t.newsQuote}”
                <div className="mt-1 text-[11.5px] text-muted">verbatim from the source text {ev ? "· quote verified against the article" : ""}</div>
              </blockquote>
            )}
            <div className="flex flex-wrap items-center gap-3 text-[13px]">
              <span>Source <b>{t.sourceKey}</b></span>
              <TrustBar value={t.trustAtEntry} />
              <span className="text-muted">trust at the time</span>
              {src && <span>now: {STATUS_ICON[src.status]} {STATUS_LABEL[src.status]}</span>}
            </div>
            {corro.length > 0 && (
              <div>
                <div className="mb-1 text-[12.5px] text-muted">Corroborating reports ({ev?.independentPublishers} independent publishers)</div>
                <ul className="space-y-1 text-[13px]">{corro.slice(0, 6).map((c) => <li key={c.id}><A href={c.url ?? "#"}>{c.headline?.slice(0, 110)}</A> <span className="text-muted">· {c.publisher ?? c.channel}</span></li>)}</ul>
              </div>
            )}
          </div>
        </Card>

        <Card title="Reason" sub="Written once at entry from the stored facts">
          <div className="text-[14px] leading-relaxed">
            {t.reasonMode === "ai" && <AiLabel />} {t.reasonText ?? "Reason is being written…"}
          </div>
          {t.lessonText && (
            <div className="mt-4 rounded-lg border border-line bg-card2 p-4 text-[13.5px] leading-relaxed">
              <div className="mb-1 text-[12px] font-medium text-muted">Lesson after close</div>{t.lessonText}
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={`Score ${t.score?.toFixed(1) ?? "—"} / 100`} sub={`Band: ${t.band} · signal #${sig?.id ?? "—"}`}>
          {parts ? (
            <div className="space-y-2.5">
              {rows.map(([k, v], i) => (
                <div key={k}>
                  <div className="flex justify-between text-[12.5px]"><span>{k}</span><span className="tnum">{v > 0 ? "+" : ""}{v.toFixed(1)}{maxes[i] ? ` / ${maxes[i]}` : ""}</span></div>
                  {maxes[i] > 0 && <div className="mt-1 h-1.5 rounded-full bg-line"><div className="h-full rounded-full bg-violet" style={{ width: `${(v / maxes[i]) * 100}%` }} /></div>}
                </div>
              ))}
              {parts.rescaled && <div className="rounded-lg bg-card2 px-2.5 py-1.5 text-[12px]">Raw {parts.raw?.toFixed(1)} of {parts.maxAvailable} → <b>{parts.total.toFixed(1)}</b> · {(parts.notes.find((n) => n.startsWith("scored out of"))) ?? `scored out of ${parts.maxAvailable}, rescaled`}</div>}
              {parts.notes.filter((n) => !n.startsWith("scored out of")).length > 0 && <ul className="mt-2 list-disc pl-4 text-[12px] text-muted">{parts.notes.filter((n) => !n.startsWith("scored out of")).map((n) => <li key={n}>{n}</li>)}</ul>}
              {!!ctx.downgrades?.length && <div className="text-[12px] text-warn">Downgraded to half size: {ctx.downgrades.join("; ")}</div>}
              <div className="rounded-lg border border-line px-2.5 py-1.5 text-[12px]"><b>Horizon: {t.horizon ?? String(ctx.horizon ?? "MULTI_DAY")}</b> — {t.horizon === "INTRADAY" ? "sold by 3:45 pm ET on the entry day" : "held under the max-hold rule (sold by 3:45 pm ET on the last allowed day)"} · <span className="text-muted">basis: {t.horizonBasis ?? String(ctx.horizonBasis ?? "type default")}</span>
                {(() => { const a = ctx.horizonAi as { suggestion?: string; quote?: string | null; verified?: boolean } | null | undefined; return a?.suggestion ? <div className="mt-0.5 text-muted"><AiLabel /> suggested {a.suggestion}{a.quote ? <> · “{a.quote.slice(0, 160)}”{a.verified ? "" : " (quote not found — ignored)"}</> : null} · shown only, never decides</div> : null; })()}
              </div>
              <div className="text-[12px] text-muted">Read by: {String(ctx.readMode ?? "—")}{read.materiality ? ` · materiality ${String(read.materiality)}/5` : ""}{read.confidence ? ` · confidence ${String(read.confidence)}` : ""}</div>
            </div>
          ) : <div className="text-[13px] text-muted">Score parts not stored.</div>}
        </Card>

        <Card title="Gates passed" sub="Every gate ran at entry; any failure would have blocked the order">
          <ul className="grid gap-1 text-[12.5px]">
            {GATES.map(([g, label]) => <li key={g} className="flex gap-2"><span className="text-good">✓</span><b className="w-11 shrink-0">{g}</b><span className="text-muted">{label}</span></li>)}
          </ul>
        </Card>

        <Card title="Sizing maths" sub="Deterministic code, not AI">
          <div className="space-y-2 text-[13px]">
            <div className="rounded-xl bg-card2 p-3 font-mono text-[11.5px] leading-relaxed">{String(notes.sizeMath ?? "—")}</div>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Size" value={pct(t.sizePct, 2)} sub={`${t.qty} shares`} />
              <Stat label="Limit" value={usd(t.limitPrice, 2)} sub={`filled ${usd(t.entryPrice, 2)}`} />
              <Stat label="Stop" value={usd(t.stopPrice, 2)} sub={`−${pct(t.stopPct, 2)} (ATR)`} />
              <Stat label="Target" value={usd(t.targetPrice, 2)} sub="bracket take-profit" />
            </div>
            <div className="text-[12px] text-muted">Sell-by {fmtIst(t.sellBy)} · {notes.riskOffHalved ? "risk-off: size halved · " : ""}{notes.cashFloorShrunk ? "shrunk to keep the cash floor · " : ""}link check {String(notes.linkStatus ?? "—")}</div>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Outcome" sub={`Benchmarked against ${benchmark} over the identical holding window`}>
          {t.status === "closed" ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="P&L" value={usdSigned(t.pnlUsd, 2)} sub={pctSigned(t.pnlPct)} valueClass={(t.pnlUsd ?? 0) < 0 ? "text-bad" : "text-good"} />
              <Stat label="S&P 500 (SPY)" value={pctSigned(t.spyReturn)} />
              <Stat label={`Sector (${t.sectorEtf ?? "n/a"})`} value={pctSigned(t.sectorReturn)} />
              <Stat label="Excess" value={pctSigned(t.excess)} sub={t.verdict ?? ""} valueClass={(t.excess ?? 0) < 0 ? "text-bad" : "text-good"} />
            </div>
          ) : <div className="text-[13px] text-muted">Still {t.status.replace("_", " ")}. Exit rules checked every tick: stop/target bracket, ratchet, adverse news, time-stop at {fmtIst(t.sellBy)}.</div>}
          {t.exitRule && <div className="mt-3 text-[13px]">Exit rule <b>{t.exitRule}</b> at {fmtIst(t.exitTime)} · {t.exitReason}</div>}
          {hist.length > 0 && (
            <div className="mt-3 text-[12.5px]">
              <div className="mb-1 text-muted">What this trade taught the system</div>
              <ul className="space-y-0.5">{hist.map((h) => <li key={h.id}><b>{h.sourceKey}</b> trust {((h.before ?? 0) * 100).toFixed(0)} → {((h.after ?? 0) * 100).toFixed(0)}</li>)}</ul>
            </div>
          )}
        </Card>
        <Card title="Orders at Alpaca (paper)" sub="Matched by client_order_id">
          {orders.length === 0 ? <div className="text-[13px] text-muted">No orders recorded.</div> : (
            <table className="tbl-plain">
              <thead><tr><th>Client order ID</th><th>Side</th><th>Type</th><th>Status</th><th>Filled</th></tr></thead>
              <tbody>{orders.map((o) => <tr key={o.id}><td className="font-mono text-[11.5px]">{o.clientOrderId ?? o.alpacaId.slice(0, 8)}</td><td>{o.side}</td><td>{o.type} {o.purpose ? `· ${o.purpose}` : ""}</td><td>{o.status}</td><td className="tnum">{o.filledQty ?? 0} @ {o.filledAvgPrice ? `$${o.filledAvgPrice.toFixed(2)}` : "—"}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
