import Link from "next/link";
import { notFound } from "next/navigation";
import { Anchor, Download, Lock, ExternalLink } from "lucide-react";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { familyLetter, familyData, tokenOk } from "@/lib/family";
import { defaultBookId, positionsSnap } from "@/lib/metrics";
import { usd, pctSigned } from "@/lib/fmt";
import { fmtIst } from "@/lib/time";
import { ThemeToggle } from "@/components/chrome";
import { AiLabel, Badge } from "@/components/ui";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your family's share — Anchorline Pilot", robots: { index: false, follow: false } };

const rupee = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(Math.round(n)).toLocaleString("en-IN")}`;
const lakh = (n: number) => (Math.abs(n) >= 1e5 ? `₹${(n / 1e5).toFixed(2)}L` : rupee(n));
const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Plain-English "why we bought" from the event type — no jargon, no numbers the records don't have. */
const WHY: Record<string, string> = {
  earnings_beat: "the company reported results better than expected",
  guidance_raise: "the company raised its outlook for the year",
  mna_target: "another company agreed to buy it",
  fda_approval: "a US regulator (FDA) approved or advanced one of its medicines or devices",
  contract_win: "it announced a significant new contract",
  buyback: "it announced it will buy back its own shares",
  dividend_increase: "it raised the dividend it pays shareholders",
  product_launch: "it launched a notable new product",
  analyst_upgrade: "an analyst raised their view of the company",
};

export default async function FamilyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params; const sp = await searchParams;
  const fid = id.toUpperCase();
  if (!/^F-\d{2}$/.test(fid) || !tokenOk(fid, sp.k)) notFound();
  const book = sp.book === "X" || sp.book === "P" ? sp.book : await defaultBookId();
  const v = await familyData(fid, book);
  if (!v) notFound();
  const [letter, pos] = await Promise.all([familyLetter(fid, book).catch(() => null), positionsSnap(book).catch(() => null)]);
  const s = v.summary;
  const share = v.fam.sharePct / 100;
  const rate = v.fx.rate;
  const cashShare = (pos?.cash ?? s.cash) * share;
  const investedShare = Math.max(0, v.value - cashShare);
  const posBy = new Map((pos?.positions ?? []).map((p) => [p.symbol, p]));
  const holdings = [
    ...s.live.map((t) => ({ t, open: true, value: (posBy.get(t.ticker)?.marketValue ?? (t.qty ?? 0) * (t.entryPrice ?? 0)) * share, pnl: (posBy.get(t.ticker)?.unrealizedPl ?? 0) * share })),
    ...s.completed.slice(0, 8).map((t) => ({ t, open: false, value: (t.qty ?? 0) * (t.exitPrice ?? 0) * share, pnl: (t.pnlUsd ?? 0) * share })),
  ];
  const evIds = holdings.map((h) => h.t.eventId).filter((x): x is number => typeof x === "number");
  const evType = new Map((evIds.length ? await db().select({ id: schema.events.id, type: schema.events.eventType }).from(schema.events).where(inArray(schema.events.id, evIds)).catch(() => []) : []).map((e) => [e.id, e.type]));
  const statementHref = `/family/${fid}/statement?k=${encodeURIComponent(sp.k ?? "")}&book=${book}`;

  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex h-[60px] max-w-5xl items-center justify-between px-4">
          <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-on-primary"><Anchor size={16} /></span><span className="text-[15px] font-semibold">Anchorline Capital</span></div>
          <div className="flex items-center gap-2"><span className="mono hidden rounded-full border border-line bg-card2 px-2.5 py-1 text-[10.5px] font-semibold text-muted sm:inline">PAPER ONLY · ALPACA</span><ThemeToggle /></div>
        </div>
      </header>
      <div className="border-b border-line bg-primary-container">
        <p className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-2 text-[12px] text-on-primary-container"><Lock size={13} />Private Family View · Token-Verified ({fid} only) · No visibility into any other client family.</p>
      </div>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold leading-[30px] tracking-[-0.4px] md:text-[28px] md:leading-[34px]">{fid} — {v.fam.name}</h1>
            <p className="mt-1 text-[13.5px] text-muted">{v.fam.sharePct.toFixed(2)}% pro-rata share of the $100,000 Anchorline {book === "P" ? "Pilot" : "Practice"} portfolio{book === "X" ? " (practice account — not the graded pilot)" : ""} · illustrative allocation</p>
          </div>
          <a id="download-statement-btn" href={statementHref} className="btn btn-primary"><Download size={15} />Download Family Statement (PDF)</a>
        </section>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <article className="card p-4"><h3 className="text-[12px] font-medium text-muted">Family Capital Contributed</h3><div className="mono mt-1 text-[20px] font-semibold">{usd(v.startValue, 2)}</div><div className="mono text-[11.5px] text-faint">{lakh(v.startValue * rate)} · {v.fam.sharePct.toFixed(2)}% share</div></article>
          <article className="card p-4"><h3 className="text-[12px] font-medium text-muted">Current Family Value</h3><div className="mono mt-1 text-[20px] font-semibold">{usd(v.value, 2)}</div><div className="mono text-[11.5px] text-faint">{lakh(v.value * rate)} at ₹{rate.toFixed(2)}/$</div></article>
          <article className="card p-4"><h3 className="text-[12px] font-medium text-muted">Net Gain / Loss</h3><div className={cn("mono mt-1 text-[20px] font-semibold", v.change >= 0 ? "text-good" : "text-bad")}>{pctSigned(v.changePct)}</div><div className="mono text-[11.5px] text-faint">{signedUsd(v.change)} · {v.change >= 0 ? "+" : ""}{rupee(v.change * rate)}</div></article>
          <article className="card p-4"><h3 className="text-[12px] font-medium text-muted">Cash vs. Invested</h3><div className="mono mt-1 text-[13px] font-semibold">{usd(cashShare, 2)} Cash</div><div className="mono text-[13px] font-semibold">{usd(investedShare, 2)} Equities</div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-card2"><div className="bg-primary" style={{ width: `${(investedShare / Math.max(1, v.value)) * 100}%` }} /><div className="bg-good" style={{ width: `${(cashShare / Math.max(1, v.value)) * 100}%` }} /></div></article>
        </section>

        <section className="card overflow-hidden">
          <div className="border-b border-line px-5 py-3.5">
            <h2 className="h-card">Family Holdings & Plain-English Trade Activity</h2>
            <p className="text-[12.5px] text-muted">Your {v.fam.sharePct.toFixed(2)}% pro-rata share in every position, explained without trading jargon</p>
          </div>
          {holdings.length === 0 ? <p className="px-5 py-8 text-center text-[13px] text-muted">No positions yet. The system only buys when a specific, verified news story qualifies.</p> : (
            <div className="overflow-x-auto">
              <table className="tbl min-w-[760px]">
                <thead><tr><th>Company</th><th>Your Pro-Rata Share (USD / ₹)</th><th>Plain-English Explanation</th><th>Source</th></tr></thead>
                <tbody>
                  {holdings.map(({ t, open, value, pnl }) => {
                    const ev = t.eventId ? evType.get(t.eventId) : null;
                    const why = (ev && WHY[ev]) || null;
                    return (
                      <tr key={t.id}>
                        <td><div className="mono text-[13px] font-semibold">{t.ticker}</div><div className="text-[12px] text-muted">{t.company ?? "—"} · {open ? "Open" : "Closed"}</div></td>
                        <td><div className="mono text-[12.5px]">{usd(value, 2)} · {rupee(value * rate)}</div><div className={cn("mono text-[12px]", pnl >= 0 ? "text-good" : "text-bad")}>{signedUsd(pnl)} ({pnl >= 0 ? "+" : ""}{rupee(pnl * rate)})</div></td>
                        <td className="max-w-[360px] text-[12.5px] leading-[18px]">Bought after {why ?? `this news: “${t.newsHeadline ?? "a verified news event"}”`}.{open ? ` It will be sold by ${fmtIst(t.sellBy)} at the latest.` : ` Sold ${t.exitRule?.startsWith("R-X2") ? "after reaching its profit target" : t.exitRule?.startsWith("R-X1") ? "by its automatic safety stop" : "on schedule"}.`}</td>
                        <td>{t.newsUrl ? <a href={t.newsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-primary hover:underline dark:text-emerald-bright">Verify News <ExternalLink size={12} /></a> : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
          <section className="card p-5">
            <div className="mb-2 flex items-center justify-between"><h2 className="h-card">This week&apos;s letter</h2>{letter?.mode === "ai" && <span className="flex items-center gap-1.5 text-[11.5px] text-muted"><AiLabel /> wording smoothed by AI; every number checked</span>}</div>
            <div className="whitespace-pre-line text-[14px] leading-[22px]">{letter?.text ?? "Your letter is being prepared."}</div>
          </section>
          <section className="card p-5">
            <h2 className="h-card mb-2">The safety rules, in plain words</h2>
            <ul className="space-y-2 text-[13px] leading-5">
              <li className="flex items-start gap-2"><Badge className="mt-0.5 shrink-0" tone="good">✓</Badge>No single company is ever more than {s.cfg.position_limit_pct}% of the money.</li>
              <li className="flex items-start gap-2"><Badge className="mt-0.5 shrink-0" tone="good">✓</Badge>The account never runs out of cash and never borrows.</li>
              <li className="flex items-start gap-2"><Badge className="mt-0.5 shrink-0" tone="good">✓</Badge>Every purchase is sold within {s.cfg.max_hold_trading_days} trading days.</li>
              <li className="flex items-start gap-2"><Badge className="mt-0.5 shrink-0" tone="good">✓</Badge>Every purchase is caused by a specific news story, with a link and a written reason.</li>
              <li className="flex items-start gap-2"><Badge className="mt-0.5 shrink-0" tone="info">i</Badge>This is a paper (practice) account. No real money is involved.</li>
            </ul>
          </section>
        </div>

        <footer className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-4 text-[11.5px] text-faint">
          <span className="mono font-semibold text-muted">PAPER TRADING ONLY</span>
          <span>Updated {fmtIst(s.lastSnapshotAt)}</span>
          <span>{v.fam.name} · {fid} · {v.fam.sharePct.toFixed(2)}% share</span>
          <span>Not investment advice.</span>
          <Link href="/why" className="underline">Why this pilot exists</Link>
        </footer>
      </main>
    </div>
  );
}
