import Link from "next/link";
import { briefData } from "@/lib/metrics";
import { biggestGap } from "@/lib/rules/score";
import { EVENT_LABEL } from "@/lib/rules/read";
import { PageHead, Card, Chip, Empty, ErrorBox, A } from "@/components/ui";
import { usd } from "@/lib/fmt";
import { fmtIst } from "@/lib/time";

export const dynamic = "force-dynamic";

type Ctx = { url?: string; headline?: string; read?: { event_type?: string; summary?: string }; downgrades?: string[] };
type Parts = Parameters<typeof biggestGap>[0];

export default async function BriefPage() {
  let b;
  try { b = await briefData(); } catch (e) { return <ErrorBox what="the brief" error={e} />; }
  const ranked = b.sigs.filter((s) => s.score !== null).slice(0, 25);
  const releases = (b.macro?.releases as { name: string; date: string }[] | null) ?? [];
  return (
    <div className="space-y-5">
      <PageHead title="Pre-market brief" sub={`The analyst's two hours of morning reading turned into a ten-minute read. Since the last close (${fmtIst(b.since)}).`} />
      <section className="hero p-6">
        <div className="display text-[22px] font-semibold md:text-[26px]">Read {b.items.toLocaleString()} items overnight · {b.candidates.length} candidate{b.candidates.length === 1 ? "" : "s"} · system plans {b.plans} entr{b.plans === 1 ? "y" : "ies"} at the open</div>
        <div className="mt-3 flex flex-wrap gap-2 text-[12.5px]">
          <span className="rounded-full border border-white/15 px-3 py-1">VIX {b.macro?.vix?.toFixed(1) ?? "n/a"}{b.macro?.vixDate ? ` (${b.macro.vixDate})` : ""}</span>
          <span className="rounded-full border border-white/15 px-3 py-1">SPY {b.macro?.spyChangePct !== null && b.macro?.spyChangePct !== undefined ? `${b.macro.spyChangePct >= 0 ? "+" : ""}${b.macro.spyChangePct.toFixed(2)}%` : "n/a"} · {b.macro?.spyClose && b.macro?.spyMa20 ? (b.macro.spyClose > b.macro.spyMa20 ? "above" : "below") + " 20-day avg" : "trend n/a"}</span>
          <span className={`rounded-full px-3 py-1 ${b.macro?.riskOff ? "bg-bad-tint text-bad-ink" : "bg-good-tint text-good-ink"}`}>{b.macro?.riskOff ? "RISK-OFF: sizes halved, −10 score" : "Regime normal"}</span>
          {b.perBook.map((p) => <span key={p.id} className="rounded-full border border-white/15 px-3 py-1">{p.name}: cash {usd(p.cash)} · {p.slots} open slots{p.active ? "" : " · not active today"}</span>)}
        </div>
      </section>
      <Card title="Ranked events" sub="Score, band, headline with link, why, and what would push it over the bar">
        {ranked.length === 0 ? <Empty title="Nothing scored since the last close">The pipeline reads every feed each minute; scored events appear here as they arrive.</Empty> : (
          <div className="overflow-x-auto">
            <table className="tbl min-w-[900px]">
              <thead><tr><th>Score</th><th>Ticker</th><th>Event</th><th>Decision</th><th>What would change it</th></tr></thead>
              <tbody>
                {ranked.map((s) => {
                  const c = (s.context ?? {}) as Ctx; const p = s.components as Parts | null;
                  const gap = p && s.decision === "near_miss" ? biggestGap(p, b.cfg.entry_threshold_half) : null;
                  return (
                    <tr key={s.id}>
                      <td className="tnum text-[16px] font-semibold">{s.score?.toFixed(0)}<div className="text-[11px] font-normal text-muted">{s.band}</div></td>
                      <td className="font-medium">{s.ticker}</td>
                      <td className="max-w-[380px]"><A href={c.url ?? "#"}>{(c.headline ?? "").slice(0, 110)}</A><div className="text-[11.5px] text-muted">{EVENT_LABEL[c.read?.event_type ?? ""] ?? c.read?.event_type} {c.read?.summary ? `· ${c.read.summary.slice(0, 120)}` : ""}</div></td>
                      <td><Chip tone={s.decision === "traded" ? "good" : s.decision === "candidate" ? "lime" : s.decision === "near_miss" ? "warn" : undefined}>{s.decision.replace("_", " ")}</Chip>{s.rejectRule && <div className="mt-1 text-[11px] text-muted">{s.rejectRule}</div>}</td>
                      <td className="max-w-[300px] text-[12.5px] text-muted">{gap ? `needs ${gap.need} more points — biggest gap: ${gap.component}` : s.rejectDetail ?? (c.downgrades?.length ? `half size: ${c.downgrades.join("; ")}` : "clears the bar")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Scheduled earnings" sub="Watchlist and held tickers (Finnhub)">
          {b.earnings.length === 0 ? <div className="text-[13px] text-muted">None for watched or held tickers today/tomorrow.</div> : <ul className="space-y-1 text-[13px]">{b.earnings.map((e) => <li key={e.symbol + e.date}><b>{e.symbol}</b> {e.date} {e.hour ?? ""}</li>)}</ul>}
        </Card>
        <Card title="Economic releases" sub="FRED release calendar">
          {releases.length === 0 ? <div className="text-[13px] text-muted">No releases listed for today.</div> : <ul className="space-y-1 text-[13px]">{releases.slice(0, 12).map((r) => <li key={r.name}>{r.name} <span className="text-muted">{r.date}</span></li>)}</ul>}
        </Card>
        <Card title="Positions to sell today" sub="Time-stops due before today's close">
          {b.sellToday.length === 0 ? <div className="text-[13px] text-muted">None.</div> : <ul className="space-y-1 text-[13px]">{b.sellToday.map((t) => <li key={t.id}><Link className="link" href={`/trades/${t.id}`}>{t.id}</Link> {t.ticker} · sell-by {fmtIst(t.sellBy)}</li>)}</ul>}
          {b.halts.length > 0 && <div className="mt-3 text-[13px]"><b>Halts on watched names:</b> {b.halts.map((h) => `${h.symbol} (${h.code})`).join(", ")}</div>}
        </Card>
      </div>
    </div>
  );
}
