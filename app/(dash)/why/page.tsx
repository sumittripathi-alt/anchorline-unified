import { PageHead, Card } from "@/components/ui";
import { CHANNELS } from "@/lib/sources/registry";

export const dynamic = "force-dynamic";

const NINE: [string, string, string, string, string][] = [
  ["01", "Problem real?", "Yes", "An analyst spends 2 hours before every US open reading announcements, filings and economic news; there is no record of why calls were made.", "/why"],
  ["02", "Workflow repeated?", "Yes", "Every trading day: read → judge → act.", "Health (ticks)"],
  ["03", "Input available?", "Yes", "SEC EDGAR, Alpaca News (Benzinga), Business Wire, PR Newswire, FDA, Fed, Finnhub, FRED — free, legal, linkable.", "Sources"],
  ["04", "Output valuable?", "Yes", "A placed, sized, rule-checked trade + daily report + go-live verdict.", "Overview, email"],
  ["05", "Impact measurable?", "Yes", "Analyst 2 h/day → ~10 min (brief); rule breaches = 0; trades with a working link = 100%; return vs S&P 500.", "Compliance board, Weekly history"],
  ["06", "ROI worth it?", "Yes", "AI cost measured per call (cents to ~$1/day) vs ~500 analyst hours a year, in ₹.", "Costs"],
  ["07", "Failure risk OK?", "Yes", "Worst normal trade ≈ 0.3% of the portfolio, < 2% on a 20% gap; halt gate; circuit breakers; stops held at the broker.", "Risk gates, Health"],
  ["08", "Judgment protected?", "Partial — no human allowed live", "Humans set the envelope by email; the system can't exceed it or learn more risk; go-live stays a committee decision.", "Conditions, Readiness"],
  ["09", "Owner clear?", "Yes", "Karthik owns the rules and receives every alert; the system owns execution.", "Footer, alerts"],
];

export default function WhyPage() {
  return (
    <div className="space-y-5">
      <PageHead title="Why this exists" sub="Anchorline Capital, a family office in Coimbatore managing the savings of 14 families, is piloting an AI system that trades US stocks in a $100,000 Alpaca paper account — on its own, while everyone in India is asleep." />
      <section className="hero p-7">
        <div className="display text-[26px] font-semibold leading-snug md:text-[32px]">“Rules decide, AI reads. The system can learn whom to trust. It can never learn to take more risk — only Karthik&apos;s email changes risk limits.”</div>
      </section>
      <Card title="Nine checks" sub="Is this worth building as an AI system?">
        <div className="overflow-x-auto">
          <table className="tbl-plain min-w-[760px]">
            <thead><tr><th>#</th><th>Check</th><th>Answer</th><th>Evidence</th><th>Where it shows</th></tr></thead>
            <tbody>{NINE.map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="font-medium">{r[1]}</td><td>{r[2]}</td><td className="text-muted">{r[3]}</td><td>{r[4]}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="How it works, in six boxes">
          <ol className="space-y-2.5 text-[14px]">
            <li><b>1 · Trigger.</b> A scheduler tick every minute (Cloudflare Worker cron, with GitHub Actions as backup) and every inbound email.</li>
            <li><b>2 · Collect.</b> Filings, press wires and news from {CHANNELS.filter((c) => c.role === "trade").length} trade feeds plus context feeds (earnings, VIX, FX, Fed).</li>
            <li><b>3 · Rules decide.</b> Cluster duplicates, filter the universe, score 0–100, run 15 risk gates, size, place a bracket order with stop and target held at the broker.</li>
            <li><b>4 · AI reads and explains.</b> Gemini Flash reads each event (strict JSON, verbatim quote verified), interprets emails, and writes reasons in plain words. It never places an order.</li>
            <li><b>5 · Act and deliver.</b> Orders in the paper account, a daily email before the US open, this dashboard, letters for families.</li>
            <li><b>6 · Learn.</b> Every closed trade is compared with the S&amp;P 500 (or the sector ETF) over the same window; the source that triggered it gains or loses trust.</li>
          </ol>
        </Card>
        <Card title="What it will not do">
          <ul className="list-disc space-y-1.5 pl-5 text-[14px]">
            <li>Touch a live account or real money — the code refuses any non-paper Alpaca URL.</li>
            <li>Borrow (margin) or short — enforced on the account and checked every tick.</li>
            <li>Put more than the position limit in one stock, or let cash go below zero.</li>
            <li>Hold anything past {""}3 trading days (or the current limit Karthik sets).</li>
            <li>Trade without a specific news event, a working link and a written reason.</li>
            <li>Change its own risk limits. Only Karthik&apos;s email does.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
