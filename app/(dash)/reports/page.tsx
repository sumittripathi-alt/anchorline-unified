import Link from "next/link";
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { TrendingUp, AlertTriangle } from "lucide-react";
import { db, schema } from "@/lib/db/client";
import { bookSummary } from "@/lib/metrics";
import { selectedBook, bookName } from "@/lib/view";
import { REP_FAMILY } from "@/lib/seed";
import { Card, ErrorBox, Badge } from "@/components/ui";
import { ReportWizard } from "@/components/ReportWizard";
import { FeedbackLog } from "@/components/FeedbackLog";
import { ReasonButton } from "@/components/TradeReasoningDrawer";
import { usdSigned } from "@/lib/fmt";

export const dynamic = "force-dynamic";

/** Start of the 7-day digest window (outside render so the page stays pure). */
function weekAgo() { return new Date(Date.now() - 7 * 86400_000); }

const fmtEtShort = (d: Date | string | null) => d ? new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " ET" : "—";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const book = await selectedBook(sp.book);
  const since = weekAgo();
  let data;
  try {
    const [s, vetoes, trustMoves, versions, feedback] = await Promise.all([
      bookSummary(book),
      db().select().from(schema.signals).where(and(gte(schema.signals.at, since), inArray(schema.signals.decision, ["near_miss", "rejected", "candidate"]), isNotNull(schema.signals.score))).orderBy(desc(schema.signals.score)).limit(40),
      db().select().from(schema.sourceTrustHistory).where(gte(schema.sourceTrustHistory.at, since)).orderBy(desc(schema.sourceTrustHistory.at)).limit(60),
      db().select().from(schema.configVersions).where(isNotNull(schema.configVersions.sourceEmailId)).orderBy(desc(schema.configVersions.version)).limit(15),
      db().select().from(schema.aiFeedback).orderBy(desc(schema.aiFeedback.at)).limit(40).catch(() => []),
    ]);
    const emailIds = versions.map((v) => v.sourceEmailId!).filter(Boolean);
    const emails = emailIds.length ? await db().select().from(schema.emailsIn).where(and(inArray(schema.emailsIn.id, emailIds), eq(schema.emailsIn.authorised, true))) : [];
    const acks = emails.length ? await db().select().from(schema.emailsOut).where(inArray(schema.emailsOut.relatedKey, emails.map((e) => `reply:${e.messageId}`))) : [];
    data = { s, vetoes, trustMoves, versions, feedback, emails, acks };
  } catch (e) { return <ErrorBox what="reports" error={e} />; }
  const { s, vetoes, trustMoves, versions, feedback, emails, acks } = data;
  const week = s.completed.filter((t) => t.exitTime && new Date(t.exitTime) >= since);
  const wins = [...week].filter((t) => (t.pnlUsd ?? 0) > 0).sort((a, b) => (b.pnlUsd ?? 0) - (a.pnlUsd ?? 0)).slice(0, 4);
  const losses = [...week].filter((t) => (t.pnlUsd ?? 0) < 0).sort((a, b) => (a.pnlUsd ?? 0) - (b.pnlUsd ?? 0)).slice(0, 3);
  const blocked = vetoes.filter((v) => v.decision !== "candidate" || Object.values((v.bookResults ?? {}) as Record<string, { decision: string }>).some((r) => r.decision === "blocked")).slice(0, 4);
  const promoted = trustMoves.filter((h) => (h.after ?? 0) - (h.before ?? 0) > 0.01).slice(0, 3);
  const demoted = trustMoves.filter((h) => (h.after ?? 0) - (h.before ?? 0) < -0.01 || (h.statusAfter !== h.statusBefore && ["probation", "red_flag"].includes(h.statusAfter ?? ""))).slice(0, 3);
  const emailBy = new Map(emails.map((e) => [e.id, e]));
  const ackBy = new Map(acks.map((a) => [a.relatedKey, a]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{bookName(book)} book · last 7 days</p>
          <p className="mt-1 text-[13px] text-muted">The weekly digest, Karthik&apos;s email directives, CIO feedback to the AI, and one-click stakeholder reports.</p>
        </div>
        <ReportWizard book={book} familyId={REP_FAMILY} />
      </div>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><TrendingUp size={15} className="text-good" />What Improved (Wins & Catalysts)</span>}>
          <ul className="space-y-2.5 text-[13px] leading-5">
            {wins.map((t) => <li key={t.id}><b className="mono">{t.ticker} ({usdSigned(t.pnlUsd, 2)}):</b> <span className="text-muted">{t.newsHeadline}</span> <ReasonButton trade={t.id} label="Why" className="ml-1 h-6" /></li>)}
            {promoted.map((h) => <li key={h.id}><b>{h.sourceKey}:</b> <span className="text-muted">trust {h.before?.toFixed(2)} → {h.after?.toFixed(2)}</span></li>)}
            {wins.length + promoted.length === 0 && <li className="text-muted">No closed winners or trust gains this week yet.</li>}
          </ul>
        </Card>
        <Card title={<span className="flex items-center gap-2"><AlertTriangle size={15} className="text-warn" />What to Watch (Losses, Risk Vetoes & Demoted Sources)</span>}>
          <ul className="space-y-2.5 text-[13px] leading-5">
            {losses.map((t) => <li key={t.id}><b className="mono">{t.ticker} ({usdSigned(t.pnlUsd, 2)}):</b> <span className="text-muted">{t.lessonText ?? `exit ${t.exitRule ?? "—"}`}</span></li>)}
            {blocked.map((v) => {
              const br = Object.values((v.bookResults ?? {}) as Record<string, { decision: string; rule?: string; detail?: string }>).find((r) => r.decision === "blocked");
              return <li key={v.id}><b className="mono">{v.ticker} {v.decision === "near_miss" ? "Near-Miss" : "Vetoed"} ({v.score?.toFixed(0)}/100):</b> <span className="text-muted">{br ? `${br.rule} — ${br.detail}` : `${v.rejectRule ?? ""} ${v.rejectDetail ?? ""}`}</span> <ReasonButton signal={v.id} label="Why" className="ml-1 h-6" /></li>;
            })}
            {demoted.map((h) => <li key={h.id}><b>{h.sourceKey}:</b> <span className="text-muted">trust {h.before?.toFixed(2)} → {h.after?.toFixed(2)}{h.statusAfter !== h.statusBefore ? ` (${h.statusBefore} → ${h.statusAfter})` : ""}</span></li>)}
            {losses.length + blocked.length + demoted.length === 0 && <li className="text-muted">Nothing flagged this week.</li>}
          </ul>
        </Card>
      </section>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <h2 className="h-card">Karthik Email Directives Log</h2>
          <Link href="/inbox" className="text-[12.5px] font-medium text-primary hover:underline dark:text-emerald-bright">Open inbox →</Link>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl min-w-[720px]">
            <thead><tr><th>Email Timestamp</th><th>Directive</th><th>Status</th><th>Confirmation</th></tr></thead>
            <tbody>
              {versions.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-muted">No email directives yet — conditions are still the v1 defaults.</td></tr>}
              {versions.map((v) => {
                const e = v.sourceEmailId ? emailBy.get(v.sourceEmailId) : undefined;
                const ack = e ? ackBy.get(`reply:${e.messageId}`) : undefined;
                return (
                  <tr key={v.version}>
                    <td className="mono whitespace-nowrap text-[12px]">{fmtEtShort(e?.receivedAt ?? v.effectiveAt)}</td>
                    <td className="max-w-[420px]"><div className="font-medium">&ldquo;{e?.subject ?? "Conditions change"}&rdquo;</div><div className="text-[12px] text-muted">{v.summary}</div></td>
                    <td><Badge tone="info">Applied · v{v.version}</Badge></td>
                    <td>{ack ? <Badge tone={ack.status === "sent" ? "good" : "warn"}>{ack.status === "sent" ? "Confirmation Sent" : ack.status}</Badge> : <Badge tone="muted">pending</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Card title="AI Feedback Log" sub="CIO notes on trades and sources. Every entry is hash-chained into the audit ledger (Trust Layer · Level 2).">
        <FeedbackLog initial={feedback.map((f) => ({ id: f.id, author: f.author, category: f.category, comment: f.comment, ticker: f.ticker, tradeId: f.tradeId, at: new Date(f.at as Date).toISOString() }))} />
      </Card>
    </div>
  );
}
