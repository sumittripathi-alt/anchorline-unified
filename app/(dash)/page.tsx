import Link from "next/link";
import { eq } from "drizzle-orm";
import { ShieldCheck, ShieldAlert, Mail } from "lucide-react";
import { bookSummary, positionsSnap, latestConfigChange, pipelineCounts, costTotals, equitySeries } from "@/lib/metrics";
import { selectedBook, bookName } from "@/lib/view";
import { latestFx } from "@/lib/store";
import { db, schema } from "@/lib/db/client";
import { verifyAuditChain } from "@/lib/audit/ledger";
import { recentSignalRows } from "@/lib/reasoning";
import { Kpi, Ticks, Badge, ErrorBox } from "@/components/ui";
import { EquityCurve, type CurvePoint } from "@/components/charts";
import { SignalsTable } from "@/components/SignalsTable";
import { usd, pct, pctSigned, inr, countdown, shortText } from "@/lib/fmt";
import { sectorExposure } from "@/lib/rules/gates";
import { etDate } from "@/lib/time";

export const dynamic = "force-dynamic";

const RANGES = [{ id: "1d", label: "1D" }, { id: "week", label: "Week" }, { id: "all", label: "Since Start" }] as const;

/** Lakh/crore formatting for the ₹ sub-line (₹88.12L). */
function inrShort(n: number) {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`;
  return inr(n);
}

async function curve(book: string, startEquity: number, range: string) {
  const since = range === "1d" ? new Date(Date.now() - 24 * 3600_000) : range === "week" ? new Date(Date.now() - 7 * 86400_000) : undefined;
  const snaps = await equitySeries(book, since);
  const anand = await db().select().from(schema.shadows).where(eq(schema.shadows.kind, "anand")).orderBy(schema.shadows.date);
  // compounding the daily all-in pick; an open pick counts at its latest mark
  const anandByDate = new Map<string, number>(); let acc = 1;
  for (const a of anand) { if (!a.date) continue; acc *= 1 + (a.returnPct ?? 0) / 100; anandByDate.set(a.date, (acc - 1) * 100); }
  const anandDates = [...anandByDate.keys()].sort();
  const anandAt = (d: string) => { let v: number | null = null; for (const k of anandDates) { if (k <= d) v = anandByDate.get(k)!; else break; } return v; };
  const step = Math.max(1, Math.ceil(snaps.length / 140));
  const firstSpy = snaps.find((s) => s.spy)?.spy ?? null;
  const base = range === "all" ? startEquity : (snaps[0]?.equity ?? startEquity);
  const pts: CurvePoint[] = [];
  snaps.forEach((s, i) => {
    if (i % step && i !== snaps.length - 1) return;
    const at = new Date(s.at as Date);
    const d = etDate(at);
    pts.push({
      t: range === "1d" ? at.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) : at.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }),
      book: s.equity ? +(((s.equity / base) - 1) * 100).toFixed(3) : null,
      spy: firstSpy && s.spy ? +(((s.spy / firstSpy) - 1) * 100).toFixed(3) : null,
      anand: anandAt(d),
    });
  });
  const last = pts[pts.length - 1];
  return { pts, last, anandTotal: anandDates.length ? anandByDate.get(anandDates[anandDates.length - 1])! : null };
}

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const book = await selectedBook(sp.book);
  const range = (typeof sp.range === "string" && RANGES.some((r) => r.id === sp.range) ? sp.range : "all") as (typeof RANGES)[number]["id"];
  let data;
  try {
    const [s, pos, cfgChange, fx, counts, cost, chain, rows] = await Promise.all([
      bookSummary(book), positionsSnap(book), latestConfigChange().catch(() => null), latestFx(), pipelineCounts(24).catch(() => null),
      costTotals().catch(() => ({ last24: 0, total: 0 })), verifyAuditChain().catch(() => null), recentSignalRows(book, 30).catch(() => []),
    ]);
    const c = await curve(book, s.book.startEquity, range).catch(() => ({ pts: [] as CurvePoint[], last: undefined, anandTotal: null }));
    data = { s, pos, cfgChange, fx, counts, cost, chain, rows, c };
  } catch (e) {
    return <ErrorBox what="the overview (database)" error={e} />;
  }
  const { s, pos, cfgChange, fx, counts, cost, chain, rows, c } = data;
  const target = 20;
  const equity = pos?.equity ?? s.equity;
  const cash = pos?.cash ?? s.cash;
  const cashPct = (cash / Math.max(1, equity)) * 100;
  const largestPos = [...(pos?.positions ?? [])].sort((a, b) => b.weightPct - a.weightPct)[0];
  const largestW = largestPos?.weightPct ?? 0;
  const topSector = sectorExposure((pos?.positions ?? []).map((p) => ({ sector: p.sector ?? null, value: p.marketValue })), equity)[0];
  const next = s.live.filter((t) => t.sellBy).sort((a, b) => +new Date(a.sellBy!) - +new Date(b.sellBy!))[0];

  const checks = [
    { name: "Largest position", ok: largestW <= s.cfg.position_limit_pct },
    { name: "Sector limits", ok: !topSector || (topSector.pct <= s.cfg.max_sector_pct && topSector.count <= s.cfg.max_positions_per_sector) },
    { name: "Cash floor", ok: cashPct >= s.cfg.cash_floor_pct - 0.5 && s.minCashPct >= 0 },
    { name: "Hold ≤ max days", ok: s.oldestHoldDay <= s.maxHoldDays },
    { name: "Every trade linked", ok: s.tradesWithoutLink === 0 },
    { name: "Zero breaches", ok: s.breaches.length === 0 },
  ];
  const passed = checks.filter((x) => x.ok).length;
  const healthScore = Math.round((passed / checks.length) * 100);
  const spyNow = c.last?.spy ?? s.spyRet;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{bookName(book)} book · $100,000 Alpaca paper account</p>
          <p className="mt-1 max-w-3xl text-[13px] text-muted">Every position opens because of a specific, verified news event and is sold within {s.cfg.max_hold_trading_days} trading days. {counts ? `Last 24 h: ${counts.items} items read · ${counts.events} events · ${counts.scored} scored · best ${counts.best.toFixed(0)} (bar ${s.cfg.entry_threshold_half}).` : ""}</p>
        </div>
        {cfgChange ? (
          <Link href="/conditions" className="chip hover:bg-hover"><Mail size={12} /> Conditions v{cfgChange.version}: {shortText(cfgChange.summary ?? "", 56)} · ack {cfgChange.ackStatus}</Link>
        ) : <span className="chip">Conditions v1 (defaults) — changed only by Karthik&apos;s email</span>}
      </div>

      {/* KPI strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Portfolio Health Score" sub={`${passed === checks.length ? "Compliant" : "Attention"} · ${passed}/${checks.length} Rules Pass`}>
          <div className="flex items-baseline gap-1"><span className="mono text-[22px] font-semibold leading-7">{healthScore}</span><span className="mono text-[12px] text-faint">/ 100</span></div>
          <Ticks value={passed} max={checks.length} n={12} tone={passed === checks.length ? "good" : passed >= 4 ? "warn" : "bad"} />
        </Kpi>
        <Kpi label="Total Equity" value={usd(equity, 2)} badge={<Badge tone={s.pnlPct >= 0 ? "good" : "bad"}>{s.pnlPct >= 0 ? "▲" : "▼"} {pctSigned(s.pnlPct)}</Badge>}
          sub={`${inrShort(equity * fx.rate)} · S&P ${pctSigned(spyNow)}`} />
        <Kpi label="Cash Reserve" value={usd(cash, 2)} badge={<span className="mono text-[12px] font-medium text-muted">{pct(cashPct, 1)}</span>} sub={`Floor ${s.cfg.cash_floor_pct}% · 1x Margin · No shorting`}>
          <div className="h-1.5 overflow-hidden rounded-full bg-card2"><div className="h-full rounded-full bg-good" style={{ width: `${Math.min(100, cashPct)}%` }} /></div>
        </Kpi>
        <Kpi label="Completed Trades" sub={`Win ${s.winRate === null ? "—" : pct(s.winRate, 1)} · ${s.live.length} Open`}>
          <div className="flex items-baseline gap-1"><span className="mono text-[22px] font-semibold leading-7">{s.completedCount}</span><span className="mono text-[12px] text-faint">/ {target} target</span></div>
          <Ticks value={s.completedCount} max={target} n={10} />
        </Kpi>
        <Kpi label="Daily AI & Infra Cost" sub={`${inr(cost.last24 * fx.rate)} · infra $0 (free tiers)`}>
          <div className="flex items-baseline gap-1"><span className="mono text-[22px] font-semibold leading-7">{usd(cost.last24, 2)}</span><span className="mono text-[12px] text-faint">/ 24 h</span></div>
        </Kpi>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <article className="card p-5 lg:col-span-8">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="h-card">Equity Curve & Benchmark</h2>
              <p className="text-[12.5px] text-muted">Cumulative paper return vs. S&amp;P 500 and the unconstrained Anand-mode shadow book</p>
            </div>
            <div className="seg" role="group" aria-label="Range">
              {RANGES.map((r) => <Link key={r.id} href={`/?range=${r.id}`} aria-pressed={range === r.id} scroll={false}>{r.label}</Link>)}
            </div>
          </header>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px]">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-[var(--series-1)]" />Anchorline Disciplined <b className="mono">{pctSigned(c.last?.book ?? s.pnlPct)}</b></span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-[var(--series-2)]" />S&amp;P 500 <b className="mono">{pctSigned(c.last?.spy ?? s.spyRet)}</b></span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-[var(--series-3)]" />Anand Mode Shadow <b className="mono">{pctSigned(c.anandTotal)}</b></span>
          </div>
          <div className="mt-2">
            {c.pts.length > 1 ? <EquityCurve data={c.pts} height={250} /> : <div className="flex h-[250px] items-center justify-center rounded-md border border-dashed border-line text-[13px] text-muted">The curve appears after the first few scheduler ticks record equity.</div>}
          </div>
        </article>

        <article className="card flex flex-col gap-4 p-5 lg:col-span-4">
          <h2 className="h-card">Committee Safeguards & Exposure</h2>
          <div>
            <div className="mono flex justify-between text-[11.5px] text-muted"><span>{pct(100 - cashPct, 1)} Invested</span><span>{pct(cashPct, 1)} Cash</span></div>
            <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-card2"><div className="bg-primary" style={{ width: `${Math.max(0, 100 - cashPct)}%` }} /><div className="bg-good" style={{ width: `${Math.min(100, cashPct)}%` }} /></div>
          </div>
          <div className="space-y-3 text-[12.5px]">
            <div>
              <div className="flex justify-between gap-2"><span className="text-muted">Largest Single Stock</span><span className="mono">{largestPos ? `${largestPos.symbol} ${pct(largestPos.weightPct, 1)}` : "—"} (Cap {s.cfg.position_limit_pct}%)</span></div>
              <div className="mt-1"><Ticks value={largestW} max={s.cfg.position_limit_pct} tone={largestW > s.cfg.position_limit_pct ? "bad" : largestW > s.cfg.position_limit_pct * 0.85 ? "warn" : "good"} /></div>
            </div>
            <div>
              <div className="flex justify-between gap-2"><span className="text-muted">Largest Sector</span><span className="mono">{topSector ? `${topSector.sector} ${pct(topSector.pct, 1)}` : "—"} (Cap {s.cfg.max_sector_pct}%)</span></div>
              <div className="mt-1"><Ticks value={topSector?.pct ?? 0} max={s.cfg.max_sector_pct} tone={topSector && topSector.pct > s.cfg.max_sector_pct * 0.85 ? "warn" : "good"} /></div>
            </div>
            <div className="flex justify-between gap-2"><span className="text-muted">Next Time-Stop</span><span className="mono">{next ? `${next.ticker} · ${countdown(next.sellBy)}` : "none open"}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted">Oldest Hold</span><span className="mono">day {s.oldestHoldDay} of {s.maxHoldDays}</span></div>
          </div>
          <Link href="/trust" className={`mt-auto flex items-center justify-between gap-2 rounded-md px-3 py-2.5 ${chain?.verified === false ? "bg-bad-tint text-bad-ink" : "bg-good-tint text-good-ink"}`}>
            <span className="flex items-center gap-1.5 text-[12px] font-medium">{chain?.verified === false ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}SHA-256 Audit Chain: {chain ? (chain.verified ? `Verified (${chain.entries} entries)` : `Broken at #${chain.brokenAtSeq}`) : "unavailable"}</span>
            <span className="hash">{chain?.latestHash ? `${chain.latestHash.slice(0, 4)}…${chain.latestHash.slice(-4)}` : ""}</span>
          </Link>
        </article>
      </section>

      <SignalsTable rows={rows} half={s.cfg.entry_threshold_half} />
    </div>
  );
}
