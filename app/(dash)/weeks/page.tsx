import Link from "next/link";
import { weeks, equitySeries, type Week } from "@/lib/metrics";
import { getBooks } from "@/lib/store";
import { PageHead, Card, Chip, Delta, Empty, ErrorBox } from "@/components/ui";
import { EquityLine } from "@/components/charts";
import { usd, usdSigned, pct, pctSigned, inr } from "@/lib/fmt";
import { fmtShortDay } from "@/lib/time";

export const dynamic = "force-dynamic";

function Metric({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex justify-between gap-2 border-b border-line py-1.5 text-[13px] last:border-0"><span className="text-muted">{k}</span><span className="tnum text-right">{v}</span></div>;
}

export default async function WeeksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const filter = sp.book === "P" || sp.book === "X" ? sp.book : "";
  let all: Week[];
  try { all = await weeks(); } catch (e) { return <ErrorBox what="weekly history" error={e} />; }
  const byBook = filter ? all.filter((w) => w.bookId === filter) : all;
  const wk = byBook.some((w) => w.key === sp.week) ? sp.week! : ""; // week selector
  const list = wk ? byBook.filter((w) => w.key === wk) : byBook;
  const q = (o: { book?: string; week?: string }) => { const u = new URLSearchParams(); if (o.book) u.set("book", o.book); if (o.week) u.set("week", o.week); const t = u.toString(); return t ? `/weeks?${t}` : "/weeks"; };
  const books = await getBooks();
  const series = await Promise.all(books.map(async (b) => ({ b, s: await equitySeries(b.id) })));
  const line: { t: string; book: number; spy: number | null }[] = [];
  for (const { b, s } of series.filter((x) => !filter || x.b.id === filter)) {
    const spy0 = s.find((x) => x.spy)?.spy ?? null;
    for (const x of s) line.push({ t: `${b.id === "P" ? "P" : "X"} ${new Date(x.at!).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric" })}`, book: ((x.equity ?? b.startEquity) / b.startEquity - 1) * 100, spy: spy0 && x.spy ? (x.spy / spy0 - 1) * 100 : null });
  }
  return (
    <div className="space-y-5">
      <PageHead title="Weekly history" sub="Week 0 = the Practice book (15–18 Dec). Week 1 = the first 5 trading days of the Pilot. Same functions feed this page, the emails and Ask Anchorline. No profit targets are shown anywhere."
        right={<>
          {[["", "All"], ["P", "Pilot"], ["X", "Practice"]].map(([k, l]) => <Link key={k} href={q({ book: k })} className={`chip px-3 py-1.5 ${filter === k ? "bg-primary text-on-primary border-primary" : ""}`}>{l}</Link>)}
          <a href="/api/export/weeks" className="chip px-3 py-1.5">Export CSV</a>
        </>} />
      {byBook.length > 1 && (
        <nav aria-label="Week selector" className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-muted">Week:</span>
          <Link href={q({ book: filter })} className={`chip px-3 py-1 ${!wk ? "bg-primary text-on-primary border-primary" : ""}`}>All weeks</Link>
          {byBook.map((w) => <Link key={w.key} href={q({ book: filter, week: w.key })} className={`chip px-3 py-1 ${wk === w.key ? "bg-primary text-on-primary border-primary" : ""}`}>{w.label}</Link>)}
        </nav>
      )}
      {list.length === 0 ? <Empty title="No weeks yet">The calendar for the books could not be loaded yet — it appears after the first scheduler tick.</Empty> : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {list.map((w, i) => {
            const bi = byBook.indexOf(w); const prev = bi > 0 ? byBook[bi - 1] : null; void i;
            const comparable = !!prev;
            return (
              <section id={w.key} key={w.key} className={`card card-pad ${w.bookId === "X" ? "" : ""}`}>
                <div className="mb-3 flex items-start justify-between">
                  <div>
                    <h2 className="display text-[20px] font-semibold">{w.label}</h2>
                    <div className="text-[12.5px] text-muted">{fmtShortDay(w.start)} – {fmtShortDay(w.end)} · {w.bookId === "P" ? "graded account" : "own practice account"}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {w.inProgress && <Chip tone="lime">in progress · day {w.daysElapsed}/{w.days.length}</Chip>}
                    {!w.started && <Chip>not started</Chip>}
                    {w.smallSample && w.started && <Chip tone="warn">small sample</Chip>}
                  </div>
                </div>
                <div className={`display tnum text-[30px] font-semibold ${w.pnl < 0 ? "text-bad" : w.pnl > 0 ? "text-good" : ""}`}>{usdSigned(w.pnl)} <span className="text-[15px] text-muted">{pctSigned(w.pnlPct)} · {inr(w.pnlInr)}</span></div>
                {comparable && (
                  <div className="mt-1 flex flex-wrap gap-3 text-[12px]">
                    <span>Δ P&amp;L <Delta v={w.pnl - prev!.pnl} d={0} suffix="$" /></span>
                    <span>Δ win rate <Delta v={w.winRate !== null && prev!.winRate !== null ? w.winRate - prev!.winRate : null} d={0} suffix=" pts" /></span>
                    <span>Δ excess <Delta v={w.excess !== null && prev!.excess !== null ? w.excess - prev!.excess : null} /></span>
                    {prev!.bookId !== w.bookId && <span className="text-muted">practice vs pilot — different accounts</span>}
                  </div>
                )}
                <div className="mt-3">
                  <Metric k="Start → end equity" v={`${usd(w.startEquity)} → ${usd(w.endEquity)}`} />
                  <Metric k="S&P 500 same days" v={pctSigned(w.spyRet)} />
                  <Metric k="Excess vs S&P 500" v={pctSigned(w.excess)} />
                  <Metric k="Anand mode (never executed)" v={pctSigned(w.anandRet)} />
                  <Metric k="Trades opened / completed" v={`${w.opened} / ${w.completed}`} />
                  <Metric k="Win rate" v={pct(w.winRate, 0)} />
                  <Metric k="Average win / loss" v={`${pctSigned(w.avgWin)} / ${pctSigned(w.avgLoss)}`} />
                  <Metric k="Best trade" v={w.best ? <Link className="link" href={`/trades/${w.best.id}`}>{w.best.id} {w.best.ticker} {usdSigned(w.best.pnlUsd)}</Link> : "—"} />
                  <Metric k="Worst trade" v={w.worst ? <Link className="link" href={`/trades/${w.worst.id}`}>{w.worst.id} {w.worst.ticker} {usdSigned(w.worst.pnlUsd)}</Link> : "—"} />
                  <Metric k="Max drawdown in week" v={pct(w.maxDd)} />
                  <Metric k="Rule breaches" v={w.breaches} />
                  <Metric k="AI + infra cost" v={`$${w.costUsd.toFixed(3)} (infra $0)`} />
                  <Metric k="Cost per completed trade" v={w.costPerTrade !== null ? `$${w.costPerTrade.toFixed(3)}` : "—"} />
                </div>
              </section>
            );
          })}
        </div>
      )}
      <Card title="Equity vs S&P 500" sub="Return since each book's start, from 4-minute account snapshots">
        {line.length > 1 ? <EquityLine data={line} /> : <Empty title="Not enough snapshots yet">The line appears after a few scheduler ticks during market hours.</Empty>}
      </Card>
    </div>
  );
}
