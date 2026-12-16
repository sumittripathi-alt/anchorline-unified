"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { X, ExternalLink, CheckCircle2, XCircle, MinusCircle, TrendingUp, TrendingDown, Scale, Quote, Send } from "lucide-react";
import type { Reasoning } from "@/lib/reasoning";
import { cn } from "@/lib/utils";

export type ReasonTarget = { trade?: string | null; signal?: number | null };

const usd = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const signed = (n: number | null | undefined, d = 2, s = "") => (n === null || n === undefined ? "—" : `${n >= 0 ? "+" : "−"}${s}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const et = (at: string | Date | null) => at ? new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET" : "—";
const left = (at: string | Date | null) => { if (!at) return ""; const h = (new Date(at).getTime() - Date.now()) / 3600_000; return h <= 0 ? "due" : h < 24 ? `${h.toFixed(1)}h left` : `${(h / 24).toFixed(1)}d left`; };

const CATEGORIES = [
  { id: "good_call", label: "Good call" },
  { id: "flag_source", label: "Flag source" },
  { id: "review_risk", label: "Review risk" },
  { id: "note", label: "Note" },
] as const;

function statusBadge(r: Reasoning) {
  const s = r.status;
  if (s === "open" || s === "pending_entry") return <span className="badge badge-info">OPEN · LONG</span>;
  if (s === "closing") return <span className="badge badge-warn">CLOSING</span>;
  if (s === "closed") return <span className={cn("badge", (r.pnlUsd ?? 0) >= 0 ? "badge-good" : "badge-bad")}>CLOSED · {signed(r.pnlUsd, 2, "$")}</span>;
  if (s === "near_miss") return <span className="badge badge-warn">NEAR-MISS</span>;
  if (s === "rejected" || s === "negative") return <span className="badge badge-bad">VETOED</span>;
  return <span className="badge badge-muted">{s.replace("_", " ").toUpperCase()}</span>;
}

export function TradeReasoningDrawer({ target, onClose }: { target: ReasonTarget | null; onClose: () => void }) {
  const [data, setData] = useState<Reasoning | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]["id"]>("note");
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!target) return;
    lastFocus.current = document.activeElement as HTMLElement | null;
    setData(null); setErr(null); setSent(null); setComment("");
    const qs = target.trade ? `trade=${encodeURIComponent(target.trade)}` : `signal=${target.signal}`;
    const ctl = new AbortController();
    fetch(`/api/reasoning?${qs}`, { signal: ctl.signal }).then((r) => r.json()).then((j) => { if (j.ok) setData(j.reasoning); else setErr(j.error || "Could not load"); }).catch((e) => { if (e.name !== "AbortError") setErr("Could not load"); });
    setTimeout(() => closeRef.current?.focus(), 30);
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { ctl.abort(); window.removeEventListener("keydown", k); document.body.style.overflow = ""; lastFocus.current?.focus?.(); };
  }, [target, onClose]);

  const submit = async () => {
    if (!data || comment.trim().length < 3) return;
    setSending(true); setSent(null);
    try {
      const r = await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tradeId: data.tradeId, signalId: data.signalId, ticker: data.ticker, category: cat, comment: comment.trim() }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setData({ ...data, feedback: [j.item, ...data.feedback] });
      setComment(""); setSent("Saved to the AI feedback log and the audit chain.");
    } catch (e) { setSent(`Not saved: ${(e as Error).message || "error"}`); }
    finally { setSending(false); }
  };

  if (!target) return null;
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <aside id="ai-reasoning-drawer" className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-card px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="mono text-[11px] text-faint">{data?.id ?? (target.trade || `S-${target.signal}`)}</span>
              {data && statusBadge(data)}
            </div>
            <h2 id="drawer-title" className="mt-1 truncate text-[18px] font-semibold tracking-[-0.2px]">{data ? `${data.ticker}${data.company ? ` — ${data.company}` : ""}` : "Loading…"}</h2>
          </div>
          <button ref={closeRef} id="close-drawer-btn" onClick={onClose} className="btn btn-icon" aria-label="Close"><X size={16} /></button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {err && <div className="rounded-md bg-bad-tint p-3 text-[13px] text-bad-ink">{err}</div>}
          {!data && !err && <div className="space-y-3">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-16" />)}</div>}
          {data && (
            <>
              <section className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line">
                {[
                  ["Entry", data.entry ? usd(data.entry) : "—"],
                  ["Size", data.sizePct !== null ? `${data.sizePct.toFixed(1)}%${data.sizeUsd ? ` (${usd(data.sizeUsd, 0)})` : ""}` : "—"],
                  data.status === "closed"
                    ? ["Exit", `${data.exitRule ?? "closed"} · ${signed(data.pnlPct, 2)}%`]
                    : ["Sell-By", data.sellBy ? `${et(data.sellBy)} (${left(data.sellBy)})` : "—"],
                ].map(([l, v]) => (
                  <div key={l} className="bg-card2 p-3"><div className="eyebrow">{l}</div><div className="mono mt-1 text-[12.5px] font-medium leading-4">{v}</div></div>
                ))}
              </section>

              <section>
                <h3 className="eyebrow mb-2">What&apos;s Happening</h3>
                <div className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                    {data.linkStatus !== null && <span className="badge badge-good"><CheckCircle2 size={11} /> HTTP {String(data.linkStatus)}</span>}
                    <span className="mono text-muted">{data.source ?? "source n/a"}{data.trust !== null ? ` · Trust ${data.trust.toFixed(2)}` : ""}</span>
                    {data.eventType && <span className="badge badge-muted">{data.eventType.replace(/_/g, " ")}</span>}
                  </div>
                  {data.url ? (
                    <a href={data.url} target="_blank" rel="noopener noreferrer" className="mt-2 flex items-start gap-1.5 text-[14px] font-medium leading-5 hover:underline">{data.headline ?? data.url}<ExternalLink size={13} className="mt-1 shrink-0 text-faint" /></a>
                  ) : <div className="mt-2 text-[14px] font-medium">{data.headline ?? "—"}</div>}
                  {data.quote && (
                    <blockquote className="mt-3 border-l-2 border-primary pl-3 text-[13px] leading-5 text-muted dark:border-emerald-bright">
                      <Quote size={12} className="mb-1 text-faint" />“{data.quote}”
                      <div className="eyebrow mt-1.5">Verbatim Verified Quote</div>
                    </blockquote>
                  )}
                </div>
              </section>

              <section>
                <h3 className="eyebrow mb-2 flex items-center gap-2">AI Reasoning · Bull vs. Bear Debate {data.debate && <span className="badge badge-muted">{data.debate.mode}</span>}</h3>
                {data.debate ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-line p-3">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-good"><TrendingUp size={14} />Bull Case <span className="mono ml-auto text-[11px] text-faint">{data.debate.bull.conviction}/100</span></div>
                        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-[18px]">{data.debate.bull.points.map((p, i) => <li key={i} className="flex gap-1.5"><span className="text-faint">•</span>{p}</li>)}</ul>
                      </div>
                      <div className="rounded-lg border border-line p-3">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-bad"><TrendingDown size={14} />Bear Case <span className="mono ml-auto text-[11px] uppercase text-faint">{data.debate.bear.riskSeverity}</span></div>
                        <ul className="mt-2 space-y-1.5 text-[12.5px] leading-[18px]">{data.debate.bear.points.map((p, i) => <li key={i} className="flex gap-1.5"><span className="text-faint">•</span>{p}</li>)}</ul>
                      </div>
                    </div>
                    <div className="rounded-lg bg-card2 p-3 text-[12.5px] leading-[18px]">
                      <div className="flex items-center gap-2"><span className={cn("badge", data.debate.verdict === "PROCEED" ? "badge-good" : data.debate.verdict === "REJECT" ? "badge-bad" : "badge-warn")}>{data.debate.verdict}</span><span className="mono text-[11px] text-muted">score {signed(data.debate.delta, 0)} (bounded ±8)</span></div>
                      <p className="mt-1.5">{data.debate.summary}</p>
                      <p className="mt-1.5 flex gap-1.5 text-muted"><Scale size={13} className="mt-0.5 shrink-0" /><span><b className="text-ink">If we do nothing:</b> {data.debate.whatIfNothing}</span></p>
                    </div>
                  </div>
                ) : <p className="text-[12.5px] text-muted">No debate on record — debates run only for scores ≥ 60 (and for signals scored after the debate engine was enabled).</p>}
              </section>

              <section>
                <div className="mb-2 flex items-baseline justify-between">
                  <h3 className="eyebrow">Quantitative Score</h3>
                  <span className="mono text-[13px] font-semibold">{data.score !== null ? `${data.score.toFixed(0)} / 100` : "—"}</span>
                </div>
                {data.components.length ? (
                  <div className="grid grid-cols-5 gap-2">
                    {data.components.map((c) => (
                      <div key={c.key} className="rounded-md border border-line p-2 text-center">
                        <div className="text-[10.5px] text-faint">{c.short}</div>
                        <div className="mono text-[13px] font-semibold">{c.value.toFixed(0)}<span className="text-[10.5px] text-faint">/{c.max}</span></div>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-[12.5px] text-muted">No score breakdown recorded.</p>}
                <div className="mono mt-2 text-[11px] text-faint">
                  {data.penalties ? `penalties ${data.penalties.toFixed(1)} · ` : ""}{data.debateDelta !== null ? `debate ${signed(data.debateDelta, 0)} from ${data.baseScore?.toFixed(1)} · ` : ""}half ≥ {data.threshold.half} · full ≥ {data.threshold.full}
                </div>
              </section>

              <section>
                <h3 className="eyebrow mb-2">Deterministic Risk & Bracket Checklist</h3>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {data.checks.map((c) => (
                    <li key={c.rule + c.label} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                      {c.state === "pass" ? <CheckCircle2 size={14} className="shrink-0 text-good" /> : c.state === "fail" ? <XCircle size={14} className="shrink-0 text-bad" /> : <MinusCircle size={14} className="shrink-0 text-faint" />}
                      <span className="mono w-11 shrink-0 text-[11px] text-faint">{c.rule}</span>
                      <span className="flex-1">{c.label}</span>
                      <span className={cn("mono max-w-[45%] truncate text-right text-[11px]", c.state === "fail" ? "text-bad" : "text-muted")} title={c.detail}>{c.detail}</span>
                    </li>
                  ))}
                </ul>
                {data.stop !== null && <div className="mono mt-2 text-[11px] text-faint">Broker-held GTC bracket · stop {usd(data.stop)} · target {usd(data.target)}</div>}
              </section>

              {(data.reason || data.lesson) && (
                <section className="space-y-2 text-[12.5px] leading-[18px]">
                  {data.reason && <div><h3 className="eyebrow mb-1">Written Reason (R-17)</h3><p className="text-muted">{data.reason}</p></div>}
                  {data.lesson && <div><h3 className="eyebrow mb-1">Lesson</h3><p className="text-muted">{data.lesson}</p></div>}
                </section>
              )}

              <section>
                <h3 className="eyebrow mb-2">CIO Feedback</h3>
                <div className="rounded-lg border border-line p-3">
                  <div className="mb-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Feedback category">
                    {CATEGORIES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={cat === c.id} aria-pressed={cat === c.id} onClick={() => setCat(c.id)} className="pill-tab">{c.label}</button>)}
                  </div>
                  <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} maxLength={1000} placeholder="Add a note for the committee — it is hash-chained into the audit ledger" className="w-full" aria-label="Feedback comment" />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-muted" role="status">{sent}</span>
                    <button onClick={submit} disabled={sending || comment.trim().length < 3} className="btn btn-primary btn-sm"><Send size={13} />{sending ? "Saving…" : "Submit"}</button>
                  </div>
                </div>
                {data.feedback.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {data.feedback.map((f) => (
                      <li key={f.id} className="rounded-md bg-card2 px-3 py-2 text-[12px]"><span className="badge badge-muted mr-1.5">{f.category.replace("_", " ")}</span>{f.comment}<div className="mono mt-0.5 text-[10.5px] text-faint">{f.author} · {new Date(f.at as unknown as string).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</div></li>
                    ))}
                  </ul>
                )}
              </section>

              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                {data.tradeId && <Link href={`/trades/${data.tradeId}`} onClick={onClose} className="btn btn-sm">Full trade record →</Link>}
                <Link href={`/trust?${data.tradeId ? `trade=${data.tradeId}` : `signal=${data.signalId}`}`} onClick={onClose} className="btn btn-sm">Open in Trust Layer →</Link>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}

/** Mount once (dashboard layout). Any client component can open the drawer with `openReasoning({ trade })`. */
export function ReasoningHost() {
  const [target, setTarget] = useState<ReasonTarget | null>(null);
  useEffect(() => {
    const h = (e: Event) => setTarget((e as CustomEvent<ReasonTarget>).detail);
    window.addEventListener("anchorline:reason", h);
    return () => window.removeEventListener("anchorline:reason", h);
  }, []);
  const close = useCallback(() => setTarget(null), []);
  return <TradeReasoningDrawer target={target} onClose={close} />;
}

export function openReasoning(t: ReasonTarget) {
  window.dispatchEvent(new CustomEvent<ReasonTarget>("anchorline:reason", { detail: t }));
}

export function ReasonButton({ trade, signal, label = "Inspect", className }: ReasonTarget & { label?: string; className?: string }) {
  return <button type="button" onClick={() => openReasoning({ trade, signal })} className={cn("btn btn-sm", className)}>{label}</button>;
}
