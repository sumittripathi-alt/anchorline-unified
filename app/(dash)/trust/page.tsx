import Link from "next/link";
import { desc, isNotNull } from "drizzle-orm";
import { ShieldCheck, ShieldAlert, Scale, ChevronDown } from "lucide-react";
import { db, schema } from "@/lib/db/client";
import { trustPayload } from "@/lib/trust";
import { reasoningFor } from "@/lib/reasoning";
import { selectedBook } from "@/lib/view";
import { ErrorBox, Empty, Badge } from "@/components/ui";
import { VerifyChainButton } from "@/components/VerifyChainButton";
import { ReasonButton } from "@/components/TradeReasoningDrawer";
import { usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = {
  order_submitted: "Order Submitted", order_filled: "Order Filled", risk_veto: "Risk Gate Veto", config_change: "Conditions Version Applied",
  karthik_directive: "Karthik Email Directive", source_trust_update: "Bayesian Source Trust Updated", AI_FEEDBACK_RECORDED: "CIO Feedback Recorded",
};

async function defaultTarget(book: string) {
  const d = (await db().select({ s: schema.tradeDebates.signalId, t: schema.tradeDebates.tradeId }).from(schema.tradeDebates).where(isNotNull(schema.tradeDebates.signalId)).orderBy(desc(schema.tradeDebates.at)).limit(1).catch(() => []))[0];
  if (d?.t) return { tradeId: d.t };
  if (d?.s) return { signalId: d.s };
  const t = (await db().select({ id: schema.trades.id, b: schema.trades.bookId }).from(schema.trades).orderBy(desc(schema.trades.createdAt)).limit(20)).find((x) => x.b === book);
  return t ? { tradeId: t.id } : null;
}

export default async function TrustPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const book = await selectedBook(sp.book);
  let payload, r;
  try {
    payload = await trustPayload(book);
    const target = sp.trade ? { tradeId: sp.trade } : sp.signal && /^\d+$/.test(sp.signal) ? { signalId: Number(sp.signal) } : await defaultTarget(book);
    r = target ? await reasoningFor(target) : null;
  } catch (e) { return <ErrorBox what="the trust layer" error={e} />; }
  const chain = payload.level2AuditTrail;
  const f = payload.level1Formulas;

  // Level 3: ranked factor attribution from the recorded score parts
  const factors = r ? [
    ...r.components.map((c) => ({ label: c.label, pts: c.value, max: c.max, note: c.key === "trust" ? `${r.source ?? "source"} · trust ${r.trust?.toFixed(2) ?? "—"}` : c.key === "event" ? (r.eventType ?? "event").replace(/_/g, " ") : `${c.value.toFixed(1)} of ${c.max}` })),
    ...(r.penalties ? [{ label: "Penalties", pts: r.penalties, max: 0, note: r.scoreNotes.filter((n) => !n.startsWith("debate")).slice(0, 2).join("; ") || "rule penalties" }] : []),
    ...(r.debateDelta !== null ? [{ label: "Bull/Bear debate", pts: r.debateDelta, max: 8, note: r.debate?.verdict ? `${r.debate.verdict} — bounded to ±8, never overrides R-01…R-17` : "bounded ±8" }] : []),
  ].sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts)) : [];
  const maxLoss = r && r.sizeUsd && r.entry && r.stop ? r.sizeUsd * (1 - r.stop / r.entry) : null;
  const upside = r && r.sizeUsd && r.entry && r.target ? r.sizeUsd * (r.target / r.entry - 1) : null;

  return (
    <div className="space-y-5">
      <section>
        <h2 className="text-[24px] font-semibold leading-[30px] tracking-[-0.4px] md:text-[28px] md:leading-[34px]">Why does Anchorline think that?</h2>
        <p className="mt-1 text-[13.5px] text-muted">Every trade, score, and risk veto is backed by auditable math, verified filings, and weighted AI factors.</p>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <aside className="card h-fit p-4 lg:col-span-3">
          <div className="eyebrow mb-3">Verification Architecture</div>
          <ol className="space-y-1">
            {[["L1", "Level 1 — Formula Transparency", "Deterministic 100-pt scoring math", "#level-1-formula"], ["L2", "Level 2 — Audit Trail", "SHA-256 immutable event chain", "#level-2-audit"], ["L3", "Level 3 — AI Confidence & Reasoning", "Weighted factors & counterfactuals", "#level-3-reasoning"]].map(([k, t, s, h]) => (
              <li key={k}><a href={h} className="flex gap-2.5 rounded-md p-2 hover:bg-hover"><span className="mono flex h-6 w-6 shrink-0 items-center justify-center rounded bg-primary-container text-[10.5px] font-semibold text-on-primary-container">{k}</span><span><span className="block text-[12.5px] font-medium leading-4">{t}</span><span className="text-[11.5px] text-muted">{s}</span></span></a></li>
            ))}
          </ol>
          <div className="mt-4 border-t border-line pt-3">
            <div className="eyebrow">Inspecting Signal</div>
            <div className="mono mt-1 text-[13px] font-semibold">{r ? `${r.id} · ${r.ticker}` : "—"}</div>
            {r && <div className="mt-2"><ReasonButton trade={r.tradeId} signal={r.signalId} label="Open reasoning drawer" className="w-full" /></div>}
            {payload.level3AiReasoning.recentDecisions.length > 0 && (
              <div className="mt-3">
                <div className="eyebrow mb-1">Inspect another</div>
                <ul className="space-y-0.5">
                  {payload.level3AiReasoning.recentDecisions.slice(0, 6).map((d) => (
                    <li key={d.id}><Link href={`/trust?trade=${d.id}`} className={cn("mono flex justify-between rounded px-2 py-1 text-[11.5px] hover:bg-hover", r?.tradeId === d.id && "bg-primary-container text-on-primary-container")}><span>{d.id} · {d.ticker}</span><span>{d.score?.toFixed(0) ?? "—"}</span></Link></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </aside>

        <div className="space-y-4 lg:col-span-9">
          {!r && <Empty title="Nothing to inspect yet">Once a signal is scored (or a trade opens), its formula, audit trail and AI factors appear here.</Empty>}

          {/* LEVEL 1 */}
          <article id="level-1-formula" className="card p-5">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="eyebrow">Level 1 · Formula</div>
                <h3 className="mt-1 text-[16px] font-semibold">{r?.score !== null && r?.score !== undefined ? `Conviction Score = ${r.score.toFixed(0)}/100` : "Conviction Score"}</h3>
              </div>
              {r?.score !== null && r?.score !== undefined && (
                <Badge tone={r.score >= r.threshold.half ? "good" : "warn"}>Threshold ≥ {r.threshold.half}/100 ({r.score >= r.threshold.half ? "PASS" : "BELOW"})</Badge>
              )}
            </header>
            {r && r.components.length > 0 && (
              <div className="mono mt-3 rounded-md bg-card2 px-3 py-2.5 text-[12.5px] leading-5">
                {r.components.map((c, i) => <span key={c.key}>{i ? " + " : ""}{c.short} {c.value.toFixed(0)}/{c.max}</span>)}
                {r.penalties ? <span> − Penalties {Math.abs(r.penalties).toFixed(0)}</span> : null}
                {r.debateDelta !== null ? <span> {r.debateDelta >= 0 ? "+" : "−"} Debate {Math.abs(r.debateDelta)}</span> : null}
              </div>
            )}
            <details className="group mt-3">
              <summary className="btn btn-sm w-fit cursor-pointer list-none">Show Formulas <ChevronDown size={13} className="transition-transform group-open:rotate-180" /></summary>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {f.map((x) => (
                  <div key={x.metric} className="rounded-md border border-line p-3">
                    <div className="text-[12.5px] font-semibold">{x.metric}</div>
                    <div className="mono mt-1.5 text-[11.5px] leading-[16px] text-muted">{x.formula}</div>
                    <div className="mono mt-1.5 text-[11px] text-ink">{x.thresholds}</div>
                    <div className="mt-1 text-[11px] text-faint">{x.source}</div>
                  </div>
                ))}
              </div>
            </details>
          </article>

          {/* LEVEL 3 */}
          <article id="level-3-reasoning" className="card p-5">
            <header>
              <div className="eyebrow">Level 3 · AI Factors</div>
              <h3 className="mt-1 text-[16px] font-semibold">Ranked Factor Attribution</h3>
            </header>
            {factors.length === 0 ? <p className="mt-2 text-[13px] text-muted">No score breakdown recorded for this item.</p> : (
              <ul className="mt-3 divide-y divide-line">
                {factors.map((x) => (
                  <li key={x.label} className="flex items-start gap-3 py-2.5">
                    <span className={cn("mono w-16 shrink-0 text-[13px] font-semibold", x.pts < 0 ? "text-bad" : "text-good")}>{x.pts >= 0 ? "+" : "−"}{Math.abs(x.pts).toFixed(0)} pts</span>
                    <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{x.label}</div><div className="text-[12px] text-muted">{x.note}</div></div>
                    {x.max > 0 && <span className="mono text-[11px] text-faint">/ {x.max}</span>}
                  </li>
                ))}
              </ul>
            )}
            {r?.debate && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-md border border-line p-3 text-[12.5px]"><div className="font-semibold text-good">Bull · {r.debate.bull.conviction}/100</div><p className="mt-1 text-muted">{r.debate.bull.thesis}</p></div>
                <div className="rounded-md border border-line p-3 text-[12.5px]"><div className="font-semibold text-bad">Bear · {r.debate.bear.riskSeverity} severity</div><p className="mt-1 text-muted">{r.debate.bear.thesis}</p></div>
              </div>
            )}
            <div className="mt-4 rounded-lg bg-card2 p-4">
              <h4 className="flex items-center gap-1.5 text-[13px] font-semibold"><Scale size={14} />What happens if we do nothing?</h4>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-md border border-line bg-card p-3">
                  <div className="eyebrow">Hold Cash (No Trade)</div>
                  <div className="mono mt-1 text-[13px] font-semibold">$0 at risk</div>
                  <p className="mt-1 text-[12px] text-muted">{r?.debate?.whatIfNothing ?? "Zero equity risk; the opportunity cost is whatever the catalyst does over the next 1–3 sessions."}</p>
                </div>
                <div className="rounded-md border border-line bg-card p-3">
                  <div className="eyebrow">Disciplined Entry{r?.sizePct ? ` (${r.sizePct.toFixed(1)}% Size)` : ""}</div>
                  <div className="mono mt-1 text-[13px] font-semibold">{upside !== null ? `Target +${usd(upside, 0)}` : r?.tradeId ? "—" : "Not entered"}</div>
                  <p className="mt-1 text-[12px] text-muted">{maxLoss !== null ? `Downside capped at −${usd(maxLoss, 0)} via the broker-held GTC stop at ${usd(r!.stop, 2)}.` : "Downside is capped by the broker-held stop once a position opens."}</p>
                </div>
              </div>
            </div>
          </article>

          {/* LEVEL 2 */}
          <article id="level-2-audit" className="card p-5">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="eyebrow">Level 2 · Audit Trail</div>
                <h3 className="mt-1 text-[16px] font-semibold">Chronological SHA-256 Event Chain</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("badge", chain.verified ? "badge-good" : "badge-bad")}>{chain.verified ? <ShieldCheck size={11} /> : <ShieldAlert size={11} />}{chain.verified ? `Chain Verified · ${chain.entries}` : `Broken at #${chain.brokenAtSeq}`}</span>
                <VerifyChainButton />
              </div>
            </header>
            {chain.entriesList.length === 0 ? <p className="mt-3 text-[13px] text-muted">No ledger entries yet. Orders, fills, risk vetoes, conditions changes, trust updates and CIO feedback are appended here as they happen.</p> : (
              <ol className="relative mt-4 space-y-3 border-l border-line pl-5">
                {chain.entriesList.slice(0, 14).map((e) => (
                  <li key={e.seq} className="relative">
                    <span className={cn("absolute top-1.5 -left-[24.5px] h-2 w-2 rounded-full", e.severity === "CRITICAL" ? "bg-bad" : e.severity === "WARN" ? "bg-warn" : "bg-good")} />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[13px] font-medium">{EVENT_LABEL[e.eventType] ?? e.eventType.replace(/_/g, " ")}</span>
                      <span className="hash">#{e.seq} · sha256:{e.entryHash.slice(0, 4)}…{e.entryHash.slice(-4)}</span>
                    </div>
                    <div className="text-[12px] text-muted">{e.summary}</div>
                    <div className="mono text-[11px] text-faint">{new Date(e.at as unknown as string).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} IST · {e.actor} · {e.entityType} {e.entityId}</div>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-4 text-[11.5px] text-faint">entryHash = SHA-256(seq | prevHash | actor | eventType | entityType | entityId | summary | payload). Editing any past row breaks every hash after it. Also available as JSON at <a className="link" href="/api/trust">/api/trust</a> and <a className="link" href="/api/audit/verify">/api/audit/verify</a>.</p>
          </article>
        </div>
      </div>
    </div>
  );
}
