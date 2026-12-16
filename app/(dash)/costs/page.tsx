import { costDaily, costByPurpose, costTotals, tradesFor } from "@/lib/metrics";
import { latestFx } from "@/lib/store";
import { PRICING, MODEL_ID } from "@/lib/ai/client";
import { env } from "@/lib/env";
import { PageHead, Card, Stat, ErrorBox, Empty } from "@/components/ui";
import { CostBars } from "@/components/charts";
import { inr } from "@/lib/fmt";

export const dynamic = "force-dynamic";

export default async function CostsPage() {
  let data;
  try { data = await Promise.all([costDaily(), costByPurpose(), costTotals(), latestFx(), tradesFor()]); } catch (e) { return <ErrorBox what="costs" error={e} />; }
  const [daily, byPurpose, totals, fx, trades] = data;
  const completed = trades.filter((t) => t.status === "closed").length;
  const ask = daily.reduce((s, d) => s + d.ask, 0);
  const hourly = Number(env("ANALYST_HOURLY_COST_INR", "1500"));
  const days = Math.max(1, daily.length);
  const hoursSaved = days * 2; // the brief: ~2 analyst hours of reading every morning
  const saved = hoursSaved * hourly;
  const running = totals.total * fx.rate;
  return (
    <div className="space-y-5">
      <PageHead title="Costs" sub={`Every AI call is metered (tokens × ${MODEL_ID} list price, estimated: $${PRICING.inputPerM}/M input, $${PRICING.outputPerM}/M output incl. thinking). Hosting, database, data feeds and email are on free tiers — infra $0. Daily ceiling $${env("AI_COST_CEILING_USD", "3")} pipeline, $${env("ASK_DAILY_COST_CEILING_USD", "1")} Ask; above it the system drops to rules-only and says so.`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Total AI cost" value={`$${totals.total.toFixed(3)}`} sub={inr(totals.total * fx.rate)} />
        <Stat label="Last 24 h" value={`$${totals.last24.toFixed(3)}`} sub={inr(totals.last24 * fx.rate)} />
        <Stat label="Ask Anchorline (all time)" value={`$${ask.toFixed(3)}`} sub="counted separately" />
        <Stat label="Per completed trade" value={completed ? `$${(totals.total / completed).toFixed(3)}` : "—"} sub={`${completed} completed`} />
        <Stat label="FX used" value={`₹${fx.rate.toFixed(2)}`} sub={`${fx.source}${fx.date ? ` · ${fx.date}` : ""}`} />
      </div>
      <Card title="ROI" sub="Analyst hours saved × analyst cost vs running cost (an estimate, stated plainly)">
        <div className="text-[15px]">≈ <b>{hoursSaved} analyst hours</b> of morning reading replaced ({days} day{days > 1 ? "s" : ""} × 2 h) × ₹{hourly.toLocaleString("en-IN")}/h = <b>{inr(saved)}</b> vs running cost <b>{inr(running)}</b> (AI) + ₹0 infra.</div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card title="Per day (IST)" sub="Pipeline AI vs Ask Anchorline">
          {daily.length ? <CostBars data={[...daily].reverse().map((d) => ({ day: d.day.slice(5), pipeline: d.pipeline, ask: d.ask }))} /> : <Empty title="No AI calls yet" />}
          {daily.length > 0 && (
            <table className="tbl-plain mt-3">
              <thead><tr><th>Day</th><th>Pipeline</th><th>Ask</th><th>₹ total</th><th>Calls</th><th>Cached</th><th>Failed</th></tr></thead>
              <tbody>{daily.slice(0, 14).map((d) => <tr key={d.day}><td>{d.day}</td><td className="tnum">${d.pipeline.toFixed(4)}</td><td className="tnum">${d.ask.toFixed(4)}</td><td className="tnum">{inr((d.pipeline + d.ask) * fx.rate)}</td><td className="tnum">{d.calls}</td><td className="tnum">{d.cached}</td><td className="tnum">{d.failed}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        <Card title="Per AI purpose">
          {byPurpose.length === 0 ? <div className="text-[13px] text-muted">No calls yet.</div> : (
            <table className="tbl-plain">
              <thead><tr><th>Purpose</th><th>Calls</th><th>Tokens in/out</th><th>Cost</th></tr></thead>
              <tbody>{byPurpose.map((p) => <tr key={p.purpose}><td>{p.purpose}</td><td className="tnum">{p.calls}</td><td className="tnum">{p.inputTokens.toLocaleString()} / {p.outputTokens.toLocaleString()}</td><td className="tnum">${p.cost.toFixed(4)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
