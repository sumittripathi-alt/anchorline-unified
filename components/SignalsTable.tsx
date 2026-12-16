"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { SignalRow } from "@/lib/reasoning";
import { openReasoning } from "./TradeReasoningDrawer";
import { cn } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "executed", label: "Executed" },
  { id: "near_miss", label: "Near-Miss" },
  { id: "vetoed", label: "Risk Vetoed" },
] as const;

const CHANNEL_LABEL: Record<string, string> = { sec_8k: "SEC 8-K", sec_form4: "SEC FORM 4", fda: "FDA", benzinga: "BENZINGA", businesswire: "BUSINESS WIRE", prnewswire: "PR NEWSWIRE", finnhub: "FINNHUB", cnbc_earnings: "CNBC" };

function impact(score: number | null) {
  if (score === null) return <span className="badge badge-muted">—</span>;
  return score >= 70 ? <span className="badge badge-good">HIGH</span> : score >= 55 ? <span className="badge badge-warn">MED</span> : <span className="badge badge-muted">LOW</span>;
}

function status(r: SignalRow, half: number) {
  if (r.kind === "open") return <span className="badge badge-info">{r.status === "pending_entry" ? "PENDING" : r.status === "closing" ? "CLOSING" : "OPEN · LONG"}</span>;
  if (r.kind === "executed") return <span className={cn("badge", (r.pnlUsd ?? 0) >= 0 ? "badge-good" : "badge-bad")}>{(r.pnlUsd ?? 0) >= 0 ? "+" : "−"}${Math.abs(r.pnlUsd ?? 0).toFixed(2)} · CLOSED</span>;
  if (r.kind === "near_miss") return <span className="badge badge-warn">NEAR-MISS (FLOOR {half})</span>;
  if (r.kind === "vetoed") return <span className="badge badge-bad">VETOED{r.rule ? ` · ${r.rule}` : ""}</span>;
  return <span className="badge badge-muted">CANDIDATE</span>;
}

export function SignalsTable({ rows, half }: { rows: SignalRow[]; half: number }) {
  const [f, setF] = useState<(typeof FILTERS)[number]["id"]>("all");
  const shown = useMemo(() => rows.filter((r) => f === "all" || (f === "executed" ? r.kind === "executed" || r.kind === "open" : r.kind === f)), [rows, f]);
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="h-card">Live AI Signals & Recent Trades</h2>
          <div className="flex gap-1.5" role="group" aria-label="Filter">
            {FILTERS.map((x) => <button key={x.id} onClick={() => setF(x.id)} aria-pressed={f === x.id} className="pill-tab">{x.label}</button>)}
          </div>
        </div>
        <Link href="/trades" className="flex items-center gap-1 text-[12.5px] font-medium text-primary hover:underline dark:text-emerald-bright">View All <ArrowRight size={14} /></Link>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl min-w-[860px]">
          <thead><tr><th>Ticker & Company</th><th>Catalyst Event & Source</th><th>Impact</th><th>Confidence</th><th>Horizon</th><th>P&amp;L / Status</th><th className="text-right">Inspect</th></tr></thead>
          <tbody id="signals-tbody">
            {shown.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-muted">Nothing in this view yet — the system only acts on verified, scored news.</td></tr>}
            {shown.map((r) => {
              const open = () => openReasoning(r.tradeId ? { trade: r.tradeId } : { signal: r.signalId });
              const conf = r.score ?? 0;
              return (
                <tr key={r.key} className="row-click" onClick={open}>
                  <td><div className="flex flex-col"><span className="mono text-[13px] font-semibold">{r.ticker}</span><span className="max-w-[180px] truncate text-[12px] text-muted">{r.company ?? r.tradeId ?? "—"}</span></div></td>
                  <td className="max-w-[340px]"><div className="flex flex-col gap-1"><span className="line-clamp-2 leading-[18px]">{r.headline ?? "—"}</span>{r.channel && <span className="badge badge-info w-fit">{CHANNEL_LABEL[r.channel] ?? r.channel.toUpperCase()}</span>}</div></td>
                  <td>{impact(r.score)}</td>
                  <td><div className="flex items-center gap-2"><span className="ticks" aria-hidden>{Array.from({ length: 10 }).map((_, i) => <span key={i} className={i < Math.round(conf / 10) ? (conf >= half ? "on" : "warn") : ""} />)}</span><span className="mono text-[12px]">{r.score !== null ? `${r.score.toFixed(0)}%` : "—"}</span></div></td>
                  <td><span className="mono text-[12px] text-muted">{r.horizon ? r.horizon.replace("_", " ").toUpperCase() : "≤3D"}</span></td>
                  <td>{status(r, half)}</td>
                  <td className="text-right"><button onClick={(e) => { e.stopPropagation(); open(); }} className="btn btn-sm" aria-label={`Inspect ${r.ticker}`}>Inspect</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
