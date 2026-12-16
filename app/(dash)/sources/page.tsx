import Link from "next/link";
import { sourcesLedger } from "@/lib/metrics";
import { getSourceHealth } from "@/lib/sources/common";
import { CHANNELS, CONSIDERED_NOT_USED, mean } from "@/lib/sources/registry";
import { STATUS_ICON, STATUS_LABEL } from "@/lib/learning/trust";
import { Card, Chip, TrustBar, Empty, ErrorBox, Badge } from "@/components/ui";
import { SourcesHealthTabs } from "@/components/SourcesHealthTabs";
import { db, schema } from "@/lib/db/client";
import { eq } from "drizzle-orm";
import { Spark } from "@/components/charts";
import { ago } from "@/lib/fmt";
import { fmtIst } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function SourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").toLowerCase(); const st = sp.status ?? ""; const sort = sp.sort ?? "seen";
  let data;
  try { data = await Promise.all([sourcesLedger(), getSourceHealth()]); } catch (e) { return <ErrorBox what="the source ledger" error={e} />; }
  const [{ rows, hist }, health] = data;
  const histBy = new Map<string, number[]>();
  for (const h of [...hist].reverse()) { const k = h.sourceKey ?? ""; histBy.set(k, [...(histBy.get(k) ?? []), h.after ?? 0]); }
  const tradeCh = CHANNELS.filter((c) => c.role === "trade");
  // average excess return vs S&P 500 of closed trades, per triggering channel
  const closed = await db().select({ key: schema.trades.sourceKey, ex: schema.trades.excess }).from(schema.trades).where(eq(schema.trades.status, "closed")).catch(() => []);
  const excessBy = new Map<string, { avg: number; n: number }>();
  for (const t of closed) { const ch = (t.key ?? "").split("|")[0]; if (!ch || t.ex === null) continue; const e = excessBy.get(ch) ?? { avg: 0, n: 0 }; e.avg = (e.avg * e.n + t.ex) / (e.n + 1); e.n++; excessBy.set(ch, e); }
  const pubsOf = (channel: string) => rows.filter((r) => !r.isChannel && r.channel === channel && (!q || r.key.toLowerCase().includes(q)) && (!st || r.status === st))
    .sort((a, b) => sort === "trust" ? mean(b) - mean(a) : sort === "n" ? b.n - a.n || b.itemsSeen - a.itemsSeen : b.itemsSeen - a.itemsSeen);
  const changes = hist.filter((h) => h.statusBefore !== h.statusAfter || Math.abs((h.after ?? 0) - (h.before ?? 0)) > 0.02).slice(0, 15);
  return (
    <div className="space-y-5">
      <SourcesHealthTabs active="sources" note="Bayesian Beta-Binomial · Losses penalized 1.25x · 3% recency fade" />
      <section id="sources-section" className="card overflow-hidden">
        <div className="border-b border-line px-5 py-3.5">
          <h2 className="h-card">Source Credibility Ledger</h2>
          <p className="text-[12.5px] text-muted">Live Bayesian trust scoring across all {tradeCh.filter((c) => !c.dropped).length} live catalyst feeds that can trigger a trade. Risk rules never change by themselves — only trust does.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl min-w-[720px]">
            <thead><tr><th>Source Feed</th><th>Tier</th><th>Trust Score</th><th>Win / Loss vs. S&amp;P 500</th><th>Status</th></tr></thead>
            <tbody>
              {tradeCh.map((c) => {
                const ch = rows.find((r) => r.isChannel && r.channel === c.channel);
                const ex = excessBy.get(c.channel);
                const st = ch?.status ?? "neutral";
                return (
                  <tr key={c.channel}>
                    <td><a href={`#${c.channel}`} className="font-medium hover:underline">{c.label}</a>{c.dropped && <div className="text-[11px] text-bad">dropped: {c.dropped}</div>}</td>
                    <td><Badge tone={c.tier === "A" ? "info" : "muted"}>Tier {c.tier}</Badge></td>
                    <td>{ch ? <TrustBar value={mean(ch)} /> : <span className="text-muted">—</span>}</td>
                    <td className="mono text-[12px]">{ch ? `${ch.wins}W / ${ch.losses}L` : "0W / 0L"}{ex ? <span className={ex.avg >= 0 ? "text-good" : "text-bad"}> · {ex.avg >= 0 ? "+" : ""}{ex.avg.toFixed(1)}%</span> : ""}</td>
                    <td><Badge tone={st === "trusted" ? "good" : st === "probation" ? "warn" : st === "red_flag" ? "bad" : "muted"}>{st === "red_flag" ? "RED-FLAGGED · SHADOW" : STATUS_LABEL[st]?.toUpperCase() ?? st}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-5">
        <Card title="Trade-reason sources" sub="Channels that can trigger a trade, with the publishers, authors and issuers the system created under each. ⭐ trusted · ⚪ neutral · 🟠 probation · 🔴 red-flagged (can only corroborate; shadow-tracked). A new publisher starts at its channel's trust and moves only with its own outcomes.">
          <form className="mb-3 flex flex-wrap gap-2" action="/sources">
            <input name="q" defaultValue={sp.q} placeholder="Search publisher" className="w-48" />
            <select name="status" defaultValue={st} aria-label="Status"><option value="">Status: all</option>{Object.keys(STATUS_LABEL).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
            <select name="sort" defaultValue={sort} aria-label="Sort"><option value="seen">Sort: items seen</option><option value="n">Sort: most outcomes</option><option value="trust">Sort: trust</option></select>
            <button className="btn btn-primary btn-sm">Apply</button>
            <Link href="/sources" className="btn btn-sm">Reset</Link>
          </form>
          {tradeCh.length === 0 ? <Empty title="No sources yet">Sources are created on the first scheduler tick (channels) and whenever a new publisher appears in a feed.</Empty> : (
            <div className="overflow-x-auto">
              <table className="tbl-plain min-w-[720px]">
                <thead><tr><th>Source</th><th>Tier</th><th>Status</th><th>Trust</th><th>Trend</th><th>W / L</th><th>Outcomes</th><th>Items seen</th></tr></thead>
                <tbody>
                  {tradeCh.map((c) => {
                    const ch = rows.find((r) => r.isChannel && r.channel === c.channel);
                    const pubs = pubsOf(c.channel); const shown = pubs.slice(0, q || st ? 50 : 6);
                    return [
                      <tr key={c.channel} id={c.channel} className="bg-card2/60">
                        <td><div className="font-semibold">{c.label}</div><div className="text-[11px] text-muted">channel · {pubs.length} {c.channel === "benzinga" ? "authors/sources" : c.channel === "sec_8k" ? "filers" : c.channel === "finnhub" ? "publishers" : "issuers"}{c.dropped ? " · " : ""}{c.dropped && <span className="text-bad">dropped: {c.dropped}</span>}</div></td>
                        <td>{c.tier}</td>
                        <td className="whitespace-nowrap">{ch ? <>{STATUS_ICON[ch.status]} {STATUS_LABEL[ch.status]}</> : "—"}</td>
                        <td>{ch ? <TrustBar value={mean(ch)} /> : "—"}</td>
                        <td><Spark values={histBy.get(c.channel) ?? []} /></td>
                        <td className="tnum">{ch ? `${ch.wins} / ${ch.losses}` : "—"}</td>
                        <td className="tnum">{ch ? ch.n.toFixed(1) : "—"}</td>
                        <td className="tnum">{ch?.itemsSeen ?? 0}<div className="text-[11px] text-muted">{ch?.lastSeenAt ? `last ${ago(ch.lastSeenAt)}` : "none yet"}</div></td>
                      </tr>,
                      ...shown.map((r) => (
                        <tr key={r.key} id={r.key}>
                          <td className="pl-6"><div className="font-medium">↳ {r.publisher}</div></td>
                          <td>{r.tier}</td>
                          <td className="whitespace-nowrap">{STATUS_ICON[r.status]} {STATUS_LABEL[r.status]}</td>
                          <td><TrustBar value={mean(r)} /></td>
                          <td><Spark values={histBy.get(r.key) ?? []} /></td>
                          <td className="tnum">{r.wins} / {r.losses}</td>
                          <td className="tnum">{r.n.toFixed(1)}</td>
                          <td className="tnum">{r.itemsSeen}<div className="text-[11px] text-muted">{r.lastSeenAt ? `last ${ago(r.lastSeenAt)}` : "—"}</div></td>
                        </tr>
                      )),
                      ...(pubs.length > shown.length ? [<tr key={`${c.channel}-more`}><td colSpan={8} className="pl-6 text-[12px] text-muted"><Link className="link" href={`/sources?q=${encodeURIComponent(c.channel)}`}>+ {pubs.length - shown.length} more under {c.label}</Link></td></tr>] : []),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Context feeds" sub="Gates and context only — never a trade reason, so no trust score. Health only.">
          <div className="overflow-x-auto">
            <table className="tbl-plain min-w-[560px]">
              <thead><tr><th>Feed</th><th>Used for</th><th>Last OK</th><th>Last error</th><th>Last batch</th></tr></thead>
              <tbody>
                {CHANNELS.filter((c) => c.role === "context").map((c) => { const h = health.find((x) => x.channel === c.channel); return (
                  <tr key={c.channel}>
                    <td className="font-medium">{c.label}</td>
                    <td className="text-[12px] text-muted">{c.why}</td>
                    <td className="whitespace-nowrap text-[12px]">{h?.lastOkAt ? ago(h.lastOkAt) : "—"}</td>
                    <td className="text-[12px]">{h?.lastErrorAt && (!h.lastOkAt || new Date(h.lastErrorAt) > new Date(h.lastOkAt)) ? <span className="text-bad">{ago(h.lastErrorAt)} · {String(h.lastError ?? "").slice(0, 60)}</span> : <span className="text-muted">—</span>}</td>
                    <td className="tnum text-[12px]">{h?.lastCount ?? "—"}</td>
                  </tr>); })}
              </tbody>
            </table>
          </div>
        </Card>
        </div>
        <div className="space-y-5">
          <Card title="What changed" sub="Trust moves caused by closed trades and shadow outcomes">
            {changes.length === 0 ? <div className="text-[13px] text-muted">No outcomes yet — trust starts at each tier&apos;s prior (A 0.67, B 0.57, C 0.40) and moves after the first closed trade.</div> : (
              <ul className="space-y-2 text-[13px]">
                {changes.map((h) => (
                  <li key={h.id} className="rounded-xl border border-line p-2.5">
                    <b>{h.sourceKey}</b> {((h.before ?? 0) * 100).toFixed(0)} → {((h.after ?? 0) * 100).toFixed(0)}
                    {h.statusBefore !== h.statusAfter && <> · {STATUS_ICON[h.statusBefore ?? "neutral"]} → {STATUS_ICON[h.statusAfter ?? "neutral"]} {STATUS_LABEL[h.statusAfter ?? "neutral"]}</>}
                    <div className="text-[11.5px] text-muted">{h.tradeId ? <Link className="link" href={`/trades/${h.tradeId}`}>{h.tradeId}</Link> : `shadow #${h.shadowId}`} · {fmtIst(h.at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Feeds we poll" sub="Verified at build time; freshness on /health">
            <ul className="space-y-2 text-[13px]">
              {CHANNELS.map((c) => { const h = health.find((x) => x.channel === c.channel); return (
                <li key={c.channel} className="flex items-start justify-between gap-2">
                  <div><b>{c.label}</b> <Chip className="ml-1">Tier {c.tier}</Chip> <Chip>{c.role}</Chip><div className="text-[11.5px] text-muted">{c.why}</div></div>
                  <span className="whitespace-nowrap text-[11.5px] text-muted">{h?.lastOkAt ? `ok ${ago(h.lastOkAt)}` : h?.lastError ? "error" : "—"}</span>
                </li>); })}
            </ul>
          </Card>
          <Card title="Considered, not used" sub="And why">
            <ul className="space-y-1.5 text-[13px]">{CONSIDERED_NOT_USED.map((c) => <li key={c.name}><b>{c.name}</b> — <span className="text-muted">{c.why}</span></li>)}</ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
