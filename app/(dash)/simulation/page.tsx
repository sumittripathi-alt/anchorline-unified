// V4 A-3 Simulation lab. Reads ONLY the separate `sim` schema written by scripts/simulate.ts. Never mixed into live
// views, weekly history, readiness or reports.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { PageHead, Card, Chip, Empty, ErrorBox, Stat } from "@/components/ui";
import { EquityLine } from "@/components/charts";
import { usd, usdSigned, pct, pctSigned } from "@/lib/fmt";
import { fmtEt } from "@/lib/time";

export const dynamic = "force-dynamic";

type T = { id: string; ticker: string; company: string; sector: string; type: string; horizon: string; horizonBasis: string; score: number; band: string; headline: string; url: string; quote: string; reason: string; entryAt: string; entry: number; qty: number; sizePct: number; stop: number; target: number; trails: number; ratchet: boolean; exitAt?: string; exit?: number; exitRule?: string; pnlUsd?: number; pnlPct?: number; spyPct?: number; excess?: number; holdDays?: number };
type Summary = { window: string; newsItems: number; positiveEvents: number; completedTrades: number; openAtEnd: number; endEquity: number; pnlUsd: number; returnPct: number; spyPct: number | null; maxPositionPct: number; minCashPct: number; longestHoldDays: number; wins: number; trustBefore: number; trustAfter: number; rejected: Record<string, number>; notReplayed: string[]; curve?: { t: string; book: number; spy: number | null }[]; config: { half: number; full: number; maxPositions: number; limitPct: number; cashFloor: number } };

export default async function SimulationPage() {
  let run: { id: number; ran_at: string; summary: Summary; trades: T[]; trust: { at: string; ticker: string; before: number; after: number; s: number }[] } | undefined;
  try {
    const r = await db().execute(sql`SELECT id, ran_at, summary, trades, trust FROM sim.runs WHERE data_source = 'SIMULATION' ORDER BY id DESC LIMIT 1`);
    run = (r as unknown as { rows: NonNullable<typeof run>[] }).rows[0];
  } catch (e) {
    if (!/does not exist/.test(String((e as Error).message))) return <ErrorBox what="the simulation lab" error={e} />;
  }
  const banner = (
    <div className="rounded-lg border border-warn/30 bg-warn/10 px-4 py-3 text-[13.5px] text-warn" role="note">
      <b>Simulation — not real trades, not the graded account.</b> A replay of past news and prices through the system&apos;s own rules on an imaginary $100,000. Nothing here was sent to a broker, and none of it appears in Overview, Weekly history, readiness, reports or Ask Anchorline.
    </div>
  );
  if (!run) return <div className="space-y-5"><PageHead title="Simulation lab" />{banner}<Empty title="No simulation run yet">Run <code>npx tsx scripts/simulate.ts</code>.</Empty></div>;
  const s = run.summary;
  const done = run.trades.filter((t) => t.exitAt);
  const rej = Object.entries(s.rejected).sort((a, b) => b[1] - a[1]);
  return (
    <div className="space-y-5">
      <PageHead title="Simulation lab" sub={`Replay of ${s.window} · ${s.newsItems.toLocaleString()} news items · rules-only read (no AI cost) · run ${fmtEt(run.ran_at)}`} right={<Chip tone="warn">SIMULATION</Chip>} />
      {banner}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Completed trades" value={String(s.completedTrades)} sub={`${s.openAtEnd} still open at the end`} />
        <Stat label="P&L" value={usdSigned(s.pnlUsd)} sub={`${pctSigned(s.returnPct)} · end ${usd(s.endEquity)}`} />
        <Stat label="S&P 500 (SPY)" value={s.spyPct === null ? "—" : pctSigned(s.spyPct)} sub="same window" />
        <Stat label="Largest position" value={pct(s.maxPositionPct, 2)} sub={`limit ${s.config.limitPct}%`} />
        <Stat label="Lowest cash" value={pct(s.minCashPct, 1)} sub={`floor ${s.config.cashFloor}%`} />
        <Stat label="Longest hold" value={`${s.longestHoldDays} trading day${s.longestHoldDays === 1 ? "" : "s"}`} sub="max 3" />
        <Stat label="Benzinga trust" value={`${s.trustBefore.toFixed(3)} → ${s.trustAfter.toFixed(3)}`} sub="losses 1.25×, 3% fade" />
      </div>
      {s.curve && s.curve.length > 1 && <Card title="Simulated book vs S&P 500" sub="% change from the start of the window, at each 15-minute bar close"><EquityLine data={s.curve} /></Card>}
      <Card title={`Simulated trades (${run.trades.length})`} sub="Every trade has its news link and the verified quote it was bought on">
        {run.trades.length === 0 ? <Empty title="No simulated trades">No signal cleared the bar and every gate in this window — see the reasons below.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="text-left text-muted"><tr>{["Trade", "Ticker", "Event · horizon", "Score", "Entry (ET)", "Exit", "Rule", "P&L", "vs SPY", "Reason"].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {run.trades.map((t) => (
                  <tr key={t.id} className="border-t border-line align-top">
                    <td className="py-2 pr-3 font-medium">{t.id}</td>
                    <td className="py-2 pr-3"><b>{t.ticker}</b><div className="text-muted">{t.sector}</div></td>
                    <td className="py-2 pr-3">{t.type.replace(/_/g, " ")}<div className="text-muted">{t.horizon}</div></td>
                    <td className="tnum py-2 pr-3">{t.score.toFixed(1)} · {t.band}</td>
                    <td className="tnum py-2 pr-3">{fmtEt(t.entryAt)}<div className="text-muted">{t.qty} @ {usd(t.entry)} ({pct(t.sizePct, 2)})</div></td>
                    <td className="tnum py-2 pr-3">{t.exitAt ? <>{fmtEt(t.exitAt)}<div className="text-muted">@ {usd(t.exit!)}</div></> : <Chip>open</Chip>}</td>
                    <td className="py-2 pr-3">{t.exitRule ?? "—"}{t.trails ? <div className="text-muted">trailed ×{t.trails}</div> : null}</td>
                    <td className={`tnum py-2 pr-3 ${(t.pnlUsd ?? 0) >= 0 ? "text-good" : "text-bad"}`}>{t.pnlUsd === undefined ? "—" : <>{usdSigned(t.pnlUsd)}<div>{pctSigned(t.pnlPct!)}</div></>}</td>
                    <td className="tnum py-2 pr-3">{t.excess === undefined ? "—" : pctSigned(t.excess)}</td>
                    <td className="max-w-[340px] py-2 pr-3 text-muted">&ldquo;{t.quote.slice(0, 140)}&rdquo; · <a href={t.url} target="_blank" rel="noreferrer" className="underline">news</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="What stopped the other signals" sub={`${s.positiveEvents} positive events read; first rule that stopped each`}>
          <ul className="space-y-1 text-[13px]">{rej.map(([k, v]) => <li key={k} className="flex justify-between border-b border-line py-1 last:border-0"><span>{k}</span><span className="tnum">{v}</span></li>)}</ul>
        </Card>
        <Card title="Source learning in the simulation" sub="Excess vs the market decides; this never changes live trust">
          {run.trust.length === 0 ? <p className="text-[13px] text-muted">No completed trade, so no trust change.</p> : (
            <ul className="space-y-1 text-[13px]">{run.trust.map((x, i) => <li key={i} className="flex justify-between border-b border-line py-1 last:border-0"><span>{x.ticker} · s {x.s.toFixed(2)}</span><span className="tnum">{x.before.toFixed(3)} → {x.after.toFixed(3)}</span></li>)}</ul>
          )}
          <p className="mt-3 text-[12px] text-muted">Not replayed (no history available or by design): {s.notReplayed.join("; ")}. {done.length} of {run.trades.length} trades completed inside the window.</p>
        </Card>
      </div>
    </div>
  );
}
