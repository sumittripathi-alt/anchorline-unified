import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { tradesFor } from "@/lib/metrics";
import { PageHead, Card, Chip, TickerMark, Empty, ErrorBox, A } from "@/components/ui";
import { usdSigned, pctSigned, pct } from "@/lib/fmt";
import { fmtIst, etDate } from "@/lib/time";
import { EVENT_LABEL } from "@/lib/rules/read";
import { ScoreReportPanel, NearMissPanel } from "@/components/score-report";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function Trades({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const f = { q: one(sp.q).trim(), book: one(sp.book), status: one(sp.status), source: one(sp.source), type: one(sp.type), exit: one(sp.exit), verdict: one(sp.verdict), sort: one(sp.sort) || "date" };
  let all;
  try { all = await tradesFor(); } catch (e) { return <ErrorBox what="trades" error={e} />; }
  const evIds = all.map((t) => t.eventId).filter((x): x is number => !!x);
  const evs = evIds.length ? await db().select({ id: schema.events.id, type: schema.events.eventType }).from(schema.events).where(inArray(schema.events.id, evIds)) : [];
  const typeOf = new Map(evs.map((e) => [e.id, e.type ?? ""]));
  const rows = all.filter((t) => {
    if (f.book && t.bookId !== f.book) return false;
    if (f.status && t.status !== f.status) return false;
    if (f.source && t.sourceKey !== f.source) return false;
    if (f.type && typeOf.get(t.eventId ?? -1) !== f.type) return false;
    if (f.exit && t.exitRule !== f.exit) return false;
    if (f.verdict && t.verdict !== f.verdict) return false;
    if (f.q) { const s = f.q.toLowerCase(); if (!`${t.id} ${t.ticker} ${t.company} ${t.newsHeadline}`.toLowerCase().includes(s)) return false; }
    return true;
  }).sort((a, b) => f.sort === "pnl" ? (b.pnlUsd ?? -1e9) - (a.pnlUsd ?? -1e9) : f.sort === "score" ? (b.score ?? 0) - (a.score ?? 0) : +new Date(b.createdAt!) - +new Date(a.createdAt!));
  const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter(Boolean) as string[])].sort();
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const Sel = ({ name, opts, label }: { name: keyof typeof f; opts: string[]; label: string }) => (
    <select name={name} defaultValue={f[name]} aria-label={label}><option value="">{label}: all</option>{opts.map((o) => <option key={o} value={o}>{name === "type" ? EVENT_LABEL[o] ?? o : name === "book" ? (o === "P" ? "Pilot" : "Practice") : o}</option>)}</select>
  );
  return (
    <div className="space-y-5">
      <PageHead title="Trades" sub="Every order in the Alpaca paper accounts carries a client_order_id like ANC-P-T023-ENTRY → open /trades/P-T023 for the full reason, evidence and outcome." right={<a href={`/api/export/trades?${qs}`} className="chip px-3 py-1.5">Export CSV</a>} />
      <Card>
        <form className="mb-4 flex flex-wrap items-center gap-2" action="/trades">
          <input name="q" defaultValue={f.q} placeholder="Ticker, headline or ID" className="w-56" />
          <Sel name="book" label="Book" opts={["P", "X"]} />
          <Sel name="status" label="Status" opts={uniq(all.map((t) => t.status))} />
          <Sel name="source" label="Source" opts={uniq(all.map((t) => t.sourceKey))} />
          <Sel name="type" label="Event" opts={uniq([...typeOf.values()])} />
          <Sel name="exit" label="Exit rule" opts={uniq(all.map((t) => t.exitRule))} />
          <Sel name="verdict" label="Verdict" opts={uniq(all.map((t) => t.verdict))} />
          <select name="sort" defaultValue={f.sort} aria-label="Sort"><option value="date">Sort: newest</option><option value="pnl">Sort: P&amp;L</option><option value="score">Sort: score</option></select>
          <button className="btn btn-primary btn-sm">Apply</button>
          <Link href="/trades" className="chip px-3 py-1.5">Reset</Link>
          <span className="ml-auto text-[12px] text-muted">{rows.length} of {all.length}</span>
        </form>
        {rows.length === 0 ? (
          <Empty title={all.length ? "No trades match these filters" : "No trades yet"}>{all.length ? "Reset the filters to see everything." : `Trades appear when a news event clears the score bar and every risk gate. Practice runs from the 15 Dec US open; Pilot from 17 Dec (today ET: ${etDate()}).`}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl min-w-[1000px]">
              <thead><tr><th>ID</th><th>Stock</th><th>News</th><th>Score</th><th>Entry</th><th>Exit</th><th>P&amp;L</th><th>vs S&amp;P 500</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td><Link href={`/trades/${t.id}`} className="font-semibold underline-offset-2 hover:underline">{t.id}</Link><div className="text-[11px] text-muted">v{t.configVersion}</div></td>
                    <td><div className="flex items-center gap-2"><TickerMark ticker={t.ticker} /><div><div className="font-medium">{t.ticker}</div><div className="max-w-[140px] truncate text-[11.5px] text-muted">{t.sector}</div></div></div></td>
                    <td className="max-w-[300px]"><A href={t.newsUrl ?? "#"}>{(t.newsHeadline ?? "—").slice(0, 90)}</A><div className="text-[11.5px] text-muted">{EVENT_LABEL[typeOf.get(t.eventId ?? -1) ?? ""] ?? ""} · {t.sourceKey}</div></td>
                    <td className="tnum">{t.score?.toFixed(0)}<div className="text-[11px] text-muted">{t.band}</div></td>
                    <td className="tnum whitespace-nowrap">{t.entryPrice ? `$${t.entryPrice.toFixed(2)}` : `≤$${t.limitPrice?.toFixed(2)}`}<div className="text-[11px] text-muted">{fmtIst(t.entryTime ?? t.entrySubmittedAt)}</div></td>
                    <td className="tnum whitespace-nowrap">{t.exitPrice ? `$${t.exitPrice.toFixed(2)}` : "—"}<div className="text-[11px] text-muted">{t.exitRule ?? (t.sellBy ? `sell-by ${fmtIst(t.sellBy)}` : "")}</div></td>
                    <td className={`tnum ${(t.pnlUsd ?? 0) < 0 ? "text-bad" : (t.pnlUsd ?? 0) > 0 ? "text-good" : ""}`}>{t.pnlUsd !== null ? usdSigned(t.pnlUsd, 2) : "—"}<div className="text-[11px]">{t.pnlPct !== null ? pctSigned(t.pnlPct) : ""}</div></td>
                    <td className="tnum">{t.excess !== null ? pctSigned(t.excess) : "—"}<div className="text-[11px] text-muted">{t.verdict ?? ""}</div></td>
                    <td><Chip tone={t.status === "closed" ? undefined : t.status === "entry_cancelled" ? "warn" : "lime"}>{t.status.replace("_", " ")}</Chip><div className="mt-1 text-[11px] text-muted">size {pct(t.sizePct, 1)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ScoreReportPanel />
      <NearMissPanel />
    </div>
  );
}
