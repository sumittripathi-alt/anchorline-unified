import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { CheckCircle2, XCircle, MinusCircle } from "lucide-react";
import { bookSummary, readiness, weeks, positionsSnap } from "@/lib/metrics";
import { db, schema } from "@/lib/db/client";
import { latestFx } from "@/lib/store";
import { selectedBook, bookName } from "@/lib/view";
import { Card, ErrorBox, Badge, Empty } from "@/components/ui";
import { WeekBars } from "@/components/charts";
import { usd, usdSigned, pct, pctSigned } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

function inrLakh(n: number) { return Math.abs(n) >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Crore` : `₹${(n / 1e5).toFixed(2)} Lakhs`; }

/** Compound the Anand-mode daily all-in picks; return total % and max drawdown %. */
function anandStats(rows: { returnPct: number | null }[]) {
  let acc = 1, peak = 1, dd = 0;
  for (const r of rows) { acc *= 1 + (r.returnPct ?? 0) / 100; peak = Math.max(peak, acc); dd = Math.max(dd, (1 - acc / peak) * 100); }
  return { ret: (acc - 1) * 100, dd, n: rows.length };
}

export default async function OwnerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const book = await selectedBook(sp.book);
  let data;
  try { data = await Promise.all([bookSummary(book), readiness(), weeks(), latestFx(), positionsSnap(book), db().select().from(schema.shadows).where(eq(schema.shadows.kind, "anand")).orderBy(asc(schema.shadows.date))]); }
  catch (e) { return <ErrorBox what="the owner view" error={e} />; }
  const [s, ready, wk, fx, pos, anand] = data;
  const a = anandStats(anand);
  const sorted = [...s.completed].sort((x, y) => (y.pnlUsd ?? 0) - (x.pnlUsd ?? 0));
  const wins = sorted.filter((t) => (t.pnlUsd ?? 0) > 0).slice(0, 3);
  const losses = [...sorted].reverse().filter((t) => (t.pnlUsd ?? 0) < 0).slice(0, 3);
  const bars = wk.filter((x) => x.bookId === book || book === "P").map((x) => ({ label: x.label.replace(" · ", " "), pnl: Math.round(x.pnl), practice: x.bookId === "X", inProgress: x.inProgress }));
  const largest = Math.max(0, ...(pos?.positions ?? []).map((p) => p.weightPct));
  const cfg = s.cfg;
  const pace = s.completedCount >= 20 ? "Target met" : "Quality over quantity";

  const scenarios = [5, cfg.position_limit_pct, 15].filter((v, i, arr) => arr.indexOf(v) === i).sort((x, y) => x - y).map((cap) => {
    const entry = Math.min(cfg.size_full_pct, cap - 1);
    return {
      cap, active: cap === cfg.position_limit_pct,
      label: cap === cfg.position_limit_pct ? `Active Pilot ${cap}% Cap` : cap < cfg.position_limit_pct ? `Conservative ${cap}% Cap` : `Aggressive ${cap}% Cap`,
      entry, maxLoss: s.equity * (entry / 100) * (cfg.stop_max_pct / 100),
      toDeploy: Math.ceil((100 - cfg.cash_floor_pct) / Math.max(0.5, entry)),
    };
  });

  return (
    <div className="space-y-5">
      <section className="card flex flex-wrap items-end justify-between gap-4 p-5">
        <div>
          <div className="eyebrow">Family Office Paper Portfolio Value · {bookName(book)}</div>
          <div className="mono mt-1 text-[30px] font-semibold leading-9 tracking-[-0.5px]">{usd(s.equity, 2)}</div>
          <div className="mono mt-0.5 text-[13px] text-muted">{inrLakh(s.equity * fx.rate)} · <span className={s.pnl >= 0 ? "text-good" : "text-bad"}>{usdSigned(s.pnl, 2)} ({pctSigned(s.pnlPct)})</span> · S&amp;P 500 {pctSigned(s.spyRet)}</div>
        </div>
        <Badge tone={ready.verdict === "PASS" ? "good" : "warn"} className="px-2.5 py-1 text-[11px]">Pilot Go-Live Readiness: {ready.verdict === "PASS" ? "PASS" : "NOT YET"}</Badge>
      </section>

      <section className="card p-5">
        <h2 className="h-card">Disciplined Portfolio vs. Anand Mode (Shadow)</h2>
        <p className="text-[12.5px] text-muted">Why spreading risk across verified ideas beats putting everything into each day&apos;s single hottest stock. The shadow is never executed.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-line p-4">
            <div className="flex items-center gap-2 text-[12.5px] font-medium"><span className="h-2 w-2 rounded-full bg-[var(--series-1)]" />Anchorline Disciplined</div>
            <div className={cn("mono mt-2 text-[26px] font-semibold", s.pnlPct >= 0 ? "text-good" : "text-bad")}>{pctSigned(s.pnlPct)}</div>
            <div className="mono mt-1 text-[11.5px] text-muted">Max Drawdown −{s.maxDrawdownPct.toFixed(1)}% · {s.breaches.length} Breaches · largest position ever {pct(s.maxWeightPct, 1)}</div>
          </div>
          <div className="rounded-lg border border-line p-4">
            <div className="flex items-center gap-2 text-[12.5px] font-medium"><span className="h-2 w-2 rounded-full bg-[var(--series-3)]" />Anand Mode: 100% Hottest Stock Shadow</div>
            <div className={cn("mono mt-2 text-[26px] font-semibold", a.ret >= 0 ? "text-good" : "text-bad")}>{a.n ? pctSigned(a.ret) : "—"}</div>
            <div className="mono mt-1 text-[11.5px] text-muted">{a.n ? `Max Drawdown −${a.dd.toFixed(1)}% · ${a.n} daily picks · would breach the ${cfg.position_limit_pct}% cap every day` : "No daily picks yet — frozen at 3 pm ET each trading day"}</div>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { l: `Max Stock ≤ ${cfg.position_limit_pct}%`, v: `${pct(Math.max(largest, s.maxWeightPct), 1)}`, ok: Math.max(largest, s.maxWeightPct) <= cfg.position_limit_pct + 0.5 },
          { l: "Never Out of Cash", v: `${pct(s.cashPct, 1)}`, ok: s.minCashPct >= 0 },
          { l: `≤ ${cfg.max_hold_trading_days}-Day Hold`, v: `Max day ${s.oldestHoldDay}`, ok: s.oldestHoldDay <= s.maxHoldDays },
          { l: "20-Trade Target", v: `${s.completedCount}/20 · ${pace}`, ok: s.completedCount >= 20, neutral: s.completedCount < 20 },
        ].map((c) => (
          <article key={c.l} className="card p-4">
            <div className="text-[12px] font-medium text-muted">{c.l}</div>
            <div className={cn("mono mt-1 text-[18px] font-semibold", c.neutral ? "" : c.ok ? "text-good" : "text-bad")}>{c.v} {c.neutral ? "" : c.ok ? "✓" : "✗"}</div>
          </article>
        ))}
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Top Wins">
          {wins.length === 0 ? <Empty title="No winning trades yet" /> : (
            <ul className="divide-y divide-line">{wins.map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0"><Link href={`/trades/${t.id}`} className="text-[13px] font-semibold hover:underline">{t.company ?? t.ticker} ({t.ticker})</Link><p className="line-clamp-2 text-[12px] text-muted">{t.newsHeadline}</p></div>
                <span className="mono shrink-0 text-[13px] font-semibold text-good">{usdSigned(t.pnlUsd, 2)}</span>
              </li>))}</ul>
          )}
        </Card>
        <Card title="Top Losses & Lessons Learned">
          {losses.length === 0 ? <Empty title="No losing trades yet" /> : (
            <ul className="divide-y divide-line">{losses.map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0"><Link href={`/trades/${t.id}`} className="text-[13px] font-semibold hover:underline">{t.company ?? t.ticker} ({t.ticker})</Link><p className="line-clamp-2 text-[12px] text-muted">{t.lessonText ? `Learned: ${t.lessonText}` : `Exit: ${t.exitRule ?? "—"}`}</p></div>
                <span className="mono shrink-0 text-[13px] font-semibold text-bad">{usdSigned(t.pnlUsd, 2)}</span>
              </li>))}</ul>
          )}
        </Card>
      </section>

      <section>
        <h2 className="h-card mb-1">Scenario Stress-Test Strip</h2>
        <p className="mb-3 text-[12.5px] text-muted">Same rules, different single-stock cap · worst case per trade = entry size × max stop ({cfg.stop_max_pct}%) on {usd(s.equity, 0)}. Illustrative only; only Karthik&apos;s email changes the cap.</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {scenarios.map((x) => (
            <article key={x.cap} className={cn("rounded-lg border p-4", x.active ? "border-primary/30 bg-primary-container dark:border-line" : "card")}>
              <div className="flex items-center justify-between"><span className="text-[13px] font-semibold">{x.label}</span>{x.active && <Badge tone="info">ACTIVE</Badge>}</div>
              <dl className="mt-3 space-y-1.5 text-[12.5px]">
                <div className="flex justify-between"><dt className="text-muted">Entry size per trade</dt><dd className="mono">{x.entry.toFixed(1)}%</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Max Single-Trade Loss</dt><dd className="mono">−{usd(x.maxLoss, 0)} ({(x.maxLoss / s.equity * 100).toFixed(2)}%)</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Positions to reach {100 - cfg.cash_floor_pct}% invested</dt><dd className="mono">{x.toDeploy}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card title="Ready for real money?" sub="Pilot book only. Rules, not opinion." action={<Badge tone={ready.verdict === "PASS" ? "good" : "warn"}>{ready.verdict}</Badge>}>
          <ul className="space-y-2">
            {ready.checks.map((c) => (
              <li key={c.name} className="flex items-start gap-2.5 text-[13px]">
                {c.na ? <MinusCircle size={15} className="mt-0.5 shrink-0 text-faint" /> : c.pass ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-good" /> : <XCircle size={15} className="mt-0.5 shrink-0 text-bad" />}
                <div><div className="font-medium">{c.name}</div><div className="text-[12px] text-muted">{c.detail}</div></div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] italic text-faint">{ready.footnote}</p>
        </Card>
        <Card title="Weekly P&L" sub="Hatched = practice account · lighter = week in progress">
          {bars.length ? <WeekBars data={bars} /> : <Empty title="No weeks yet" />}
        </Card>
      </section>
    </div>
  );
}
