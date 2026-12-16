import Link from "next/link";
import { scoreReport, recentNearMisses } from "@/lib/metrics";
import { Card, Chip, A } from "@/components/ui";
import { EVENT_LABEL } from "@/lib/rules/read";
import { fmtIst } from "@/lib/time";
import { pctSigned } from "@/lib/fmt";
import { NEAR_MISS_BAND } from "@/lib/rules/score";

/** P0-1 a: Last 24 h scores — how every scored signal split across the five components, and what starved them. */
export async function ScoreReportPanel({ hours = 24 }: { hours?: number }) {
  const r = await scoreReport(hours);
  const maxBucket = Math.max(1, ...r.buckets.map((b) => b.n));
  return (
    <Card title={`Last ${hours} h scores`} sub={`${r.n} signals scored of ${r.allSignals} seen · best ${r.best?.toFixed(1) ?? "—"} · bars: half ${r.half}, full ${r.full}`}>
      {r.n === 0 ? <div className="text-[13px] text-muted">No signals scored in the last {hours} hours.</div> : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Average per component (share of its maximum)</div>
            <ul className="space-y-2">
              {r.comps.map((c) => (
                <li key={c.key}>
                  <div className="flex items-center justify-between text-[13px]"><span>{c.label}{c.key === r.starving.key && <Chip className="ml-2" tone="bad">lowest</Chip>}</span><span className="tnum text-muted">{c.avg.toFixed(1)} / {c.max} · zero in {(c.zeroShare * 100).toFixed(0)}%</span></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-card2"><div className={`h-full rounded-full ${c.key === r.starving.key ? "bg-bad" : "bg-good"}`} style={{ width: `${Math.max(2, c.share * 100)}%` }} /></div>
                </li>
              ))}
              <li className="text-[12px] text-muted">Penalties average {r.penAvg.toFixed(1)} points.</li>
            </ul>
          </div>
          <div>
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Score distribution</div>
            <ul className="space-y-1.5">
              {r.buckets.map((b) => (
                <li key={b.key} className="flex items-center gap-2 text-[13px]"><span className="w-40 shrink-0 text-muted">{b.key}</span><span className="h-3 rounded bg-violet/70" style={{ width: `${(b.n / maxBucket) * 60}%`, minWidth: b.n ? 4 : 0 }} /><span className="tnum">{b.n}</span></li>
              ))}
            </ul>
            <div className="mb-1 mt-4 text-[12px] font-semibold uppercase tracking-wide text-muted">Top scores</div>
            <table className="tbl-plain">
              <thead><tr><th>Stock</th><th>Score</th><th title="trust · event · corroboration · confirmation · freshness · penalties">T · E · C · M · F · P</th><th>Outcome</th></tr></thead>
              <tbody>{r.top.slice(0, 6).map((t) => (
                <tr key={t.id}>
                  <td><b>{t.ticker}</b><div className="max-w-[180px] truncate text-[11px] text-muted">{EVENT_LABEL[t.type] ?? t.type}</div></td>
                  <td className="tnum">{t.score.toFixed(1)}</td>
                  <td className="tnum whitespace-nowrap text-[12px]">{[t.components.trust, t.components.event, t.components.corroboration, t.components.confirmation, t.components.freshness, t.components.penalties].map((x) => Number(x ?? 0).toFixed(0)).join(" · ")}</td>
                  <td><Chip tone={t.decision === "candidate" || t.decision === "traded" ? "good" : t.decision === "near_miss" ? "warn" : undefined}>{t.decision.replace("_", " ")}</Chip></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
      <p className="mt-3 text-[12px] text-muted">Lowest component over the window: <b>{r.starving.label}</b> ({(r.starving.share * 100).toFixed(0)}% of its maximum on average). See <Link href="/calibration" className="underline">Calibration</Link> for the v2 rules and the replay.</p>
    </Card>
  );
}

/** P0-1 b: near-misses — scored within NEAR_MISS_BAND of the half bar, with the missing component and the shadow result. */
export async function NearMissPanel() {
  const rows = await recentNearMisses(72, 30);
  return (
    <Card title="Near-misses" sub={`Scored within ${NEAR_MISS_BAND} points of the half-size bar but below it (last 72 h). Each is shadow-tracked: what the trade would have done vs the S&P 500.`}>
      {rows.length === 0 ? <div className="text-[13px] text-muted">No near-misses in the last 72 hours.</div> : (
        <div className="overflow-x-auto">
          <table className="tbl-plain min-w-[760px]">
            <thead><tr><th>When</th><th>Stock</th><th>News</th><th>Score</th><th>What was missing</th><th>Shadow vs S&amp;P</th></tr></thead>
            <tbody>{rows.map((n) => (
              <tr key={n.id}>
                <td className="whitespace-nowrap text-muted">{fmtIst(n.at)}</td>
                <td><b>{n.ticker}</b><div className="text-[11px] text-muted">{EVENT_LABEL[n.type] ?? n.type}</div></td>
                <td className="max-w-[300px]">{n.url ? <A href={n.url}>{n.headline.slice(0, 90)}</A> : n.headline.slice(0, 90)}<div className="text-[11px] text-muted">{n.source}</div></td>
                <td className="tnum">{n.score.toFixed(1)}</td>
                <td className="max-w-[260px] text-[12px] text-muted">{(n.detail ?? "").replace(/^score [\d.]+ < \d+; /, "")}</td>
                <td className="tnum">{n.shadowExcess !== null ? pctSigned(n.shadowExcess) : <span className="text-muted">tracking</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
