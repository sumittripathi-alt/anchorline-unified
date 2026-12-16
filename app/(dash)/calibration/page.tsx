import { desc } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { calibrationPanel } from "@/lib/metrics";
import { EVENT_LABEL, DEFAULT_WEIGHTS } from "@/lib/rules/read";
import { PageHead, Card, Chip, ErrorBox } from "@/components/ui";
import { pct, pctSigned } from "@/lib/fmt";
import { fmtIst } from "@/lib/time";
import { kvGet } from "@/lib/store";
import { ScoreReportPanel } from "@/components/score-report";
import type { replayV2 } from "@/lib/replay";

export const dynamic = "force-dynamic";

type RunRow = { type: string; n: number; median2d: number | null; hitRate: number | null; oldWeight: number; newWeight: number; applied: boolean };

export default async function CalibrationPage() {
  let data;
  try {
    data = await Promise.all([
      calibrationPanel(),
      db().select().from(schema.calibrationRuns).orderBy(desc(schema.calibrationRuns.ranAt)).limit(1),
      db().select().from(schema.eventTypeStats),
      kvGet<Awaited<ReturnType<typeof replayV2>>>("replay:v2"),
    ]);
  } catch (e) { return <ErrorBox what="calibration" error={e} />; }
  const [panel, runs, stats, replayKv] = data;
  const replay = replayKv?.value ?? null;
  const run = runs[0];
  const results = ((run?.results as { rows?: RunRow[]; note?: string } | null)?.rows ?? []) as RunRow[];
  return (
    <div className="space-y-5">
      <PageHead title="Calibration" sub="Does a higher score actually mean a better trade? Measured on closed trades and shadow-tracked near-misses. Replay data stays in its own table and never appears in live views." />
      <Card title="Score vs outcome" sub="Hit rate = beat the S&P 500 (excess > 0). n < 5 → not enough data.">
        <p className="display mb-4 text-[18px] font-semibold">{panel.headline}</p>
        <div className="grid gap-5 lg:grid-cols-2">
          <table className="tbl-plain">
            <thead><tr><th>Score band</th><th>n</th><th>Hit rate</th><th>Avg excess</th></tr></thead>
            <tbody>{panel.bands.map((b) => <tr key={b.key}><td>{b.key}</td><td className="tnum">{b.n}</td><td className="tnum">{b.enough ? pct(b.hitRate, 0) : "not enough data"}</td><td className="tnum">{b.enough ? pctSigned(b.avgExcess) : "—"}</td></tr>)}</tbody>
          </table>
          <table className="tbl-plain">
            <thead><tr><th>Event type</th><th>n</th><th>Hit rate</th><th>Avg excess</th></tr></thead>
            <tbody>{panel.types.length === 0 ? <tr><td colSpan={4} className="text-muted">No closed trades yet.</td></tr> : panel.types.map((b) => <tr key={b.key}><td>{EVENT_LABEL[b.key] ?? b.key}</td><td className="tnum">{b.n}</td><td className="tnum">{b.enough ? pct(b.hitRate, 0) : "not enough data"}</td><td className="tnum">{b.enough ? pctSigned(b.avgExcess) : "—"}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
      <Card title="Event-type weights" sub={run ? `Last calibration replay ${fmtIst(run.ranAt)} · window ${run.window}` : "Calibration replay (scripts/calibrate.ts, rules-only, no AI cost) has not been run yet — weights are the defaults."}>
        <table className="tbl-plain">
          <thead><tr><th>Event type</th><th>Default</th><th>Calibrated</th><th>Replay n</th><th>Median 2-day excess</th><th>Hit rate</th><th>Live outcomes (n)</th></tr></thead>
          <tbody>
            {Object.keys(DEFAULT_WEIGHTS).map((t) => {
              const st = stats.find((s) => s.type === t); const r = results.find((x) => x.type === t);
              return (
                <tr key={t}>
                  <td>{EVENT_LABEL[t] ?? t}</td>
                  <td className="tnum">{DEFAULT_WEIGHTS[t].toFixed(2)}</td>
                  <td className="tnum">{st?.calibratedWeight != null ? <b>{st.calibratedWeight.toFixed(2)}</b> : "—"}{r && r.oldWeight !== r.newWeight ? <Chip className="ml-1" tone="violet">{r.oldWeight.toFixed(2)} → {r.newWeight.toFixed(2)}</Chip> : null}</td>
                  <td className="tnum">{r?.n ?? "—"}</td>
                  <td className="tnum">{r?.median2d != null ? pctSigned(r.median2d * 100) : "—"}</td>
                  <td className="tnum">{r?.hitRate != null ? pct(r.hitRate * 100, 0) : "—"}</td>
                  <td className="tnum">{st ? st.n.toFixed(1) : "0"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-[12px] text-muted">Rule: weight = clamp(0.2 + 0.6 × median 2-day excess in percentage points, 0.1, 1.0) when n ≥ 15, else keep the default (the brief&apos;s &ldquo;6 ×&rdquo; is scaled so a +1.3% median reaches ~1.0 — see DECISIONS.md). Thresholds may only be recommended within 60–80; risk parameters are never changed by calibration. {run ? `${(run.results as { events?: number })?.events ?? "?"} positive single-ticker events replayed.` : ""}</p>
      </Card>
      <Card title="Scoring rules v2 (16 Dec)" sub="What changed after the first practice session scored 0 trades">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px]">
          <li><b>Event weights calibrated</b> from 90 days of history (table above) instead of hand-set defaults.</li>
          <li><b>Corroboration check:</b> other publishers carrying the same ticker within 12 h before / 6 h after, with the same event family (or similar headline), now count — before, only near-identical headlines merged, so a company press release and the news story about it never corroborated each other.</li>
          <li><b>Risk-off no longer costs 10 points.</b> A risk-off market still halves every position and blocks full size; the score penalty counted the same risk twice.</li>
          <li><b>Near-miss</b> now means within 15 points of the half-size bar (it used to label every score below the bar, down to 10). Recaps that aren&apos;t new information are rejections, not near-misses.</li>
          <li>Bars unchanged: half {replay?.half ?? 60}, full {replay?.full ?? 70} (the brief allows 60–80 only; the floor never moves).</li>
        </ul>
      </Card>
      <Card title={`Replay: last ${replay?.hours ?? 24} h under v2 rules`} sub={replay ? `Run ${fmtIst(new Date(replay.at))} · signals since ${fmtIst(new Date(replay.since))} · upper bound — entry gates (hours, cash floor, limits, link check) still apply at order time` : "Not run yet — scripts/replay-v2.ts"}>
        {replay ? (
          <>
            <div className="mb-3 grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
              <div><div className="text-muted">Scored</div><div className="display text-[22px] font-semibold">{replay.scored}</div></div>
              <div><div className="text-muted">Cleared the bar (v1)</div><div className="display text-[22px] font-semibold">{replay.oldCleared}</div></div>
              <div><div className="text-muted">Cleared the bar (v2)</div><div className="display text-[22px] font-semibold">{replay.newCleared}</div></div>
              <div><div className="text-muted">Average score v1 → v2</div><div className="display text-[22px] font-semibold">{replay.avgOld.toFixed(1)} → {replay.avgNew.toFixed(1)}</div></div>
            </div>
            <table className="tbl-plain">
              <thead><tr><th>Stock</th><th>Event</th><th>v1</th><th>v2</th><th>v2 band</th><th>Corroboration</th></tr></thead>
              <tbody>{replay.top.slice(0, 10).map((t) => <tr key={t.signalId}><td><b>{t.ticker}</b></td><td>{EVENT_LABEL[t.type] ?? t.type}</td><td className="tnum">{t.oldScore.toFixed(1)}</td><td className="tnum">{t.newScore.toFixed(1)}</td><td><Chip tone={t.newBand === "none" ? undefined : "good"}>{t.newBand}</Chip></td><td className="tnum">{t.corrOld} → {t.corrNew}{t.matched.length ? <span className="text-[11px] text-muted"> ({t.matched.join(", ")})</span> : null}</td></tr>)}</tbody>
            </table>
          </>
        ) : <div className="text-[13px] text-muted">No replay stored.</div>}
      </Card>
      <ScoreReportPanel />
    </div>
  );
}
