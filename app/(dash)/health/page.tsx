import Link from "next/link";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { ShieldCheck, ShieldAlert, CheckCircle2, XCircle } from "lucide-react";
import { healthSnapshot } from "@/lib/health";
import { lastTicks, pipelineCounts, costByPurpose, costDaily } from "@/lib/metrics";
import { db, schema } from "@/lib/db/client";
import { verifyAuditChain } from "@/lib/audit/ledger";
import { runGolden } from "@/lib/golden";
import { latestFx } from "@/lib/store";
import { MODEL_ID } from "@/lib/ai/client";
import { Card, Chip, Stat, ErrorBox, Badge } from "@/components/ui";
import { SourcesHealthTabs } from "@/components/SourcesHealthTabs";
import { VerifyChainButton } from "@/components/VerifyChainButton";
import { fmtIst } from "@/lib/time";
import { cn } from "@/lib/utils";

const PURPOSE_LABEL: Record<string, string> = { event_read: "Event Reader", second_opinion: "Second Opinion", debate: "Bull/Bear Debate", ask: "Ask Anchorline", reason_writer: "Reason Writer", lesson_writer: "Lesson Writer", report_summary: "Report Summary", family_letter: "Family Letter", email_parse: "Email Parser" };

export const dynamic = "force-dynamic";

export default async function HealthPage() {
  let data;
  try {
    data = await Promise.all([healthSnapshot(), lastTicks(25), pipelineCounts(24), verifyAuditChain().catch(() => null), costByPurpose().catch(() => []), costDaily().catch(() => []), latestFx(),
      db().select({ c: sql<number>`count(*)` }).from(schema.auditLog).where(eq(schema.auditLog.action, "email_ignored")).then((r) => Number(r[0]?.c ?? 0)).catch(() => 0)]);
  } catch (e) { return <ErrorBox what="health" error={e} />; }
  const [h, ticks, counts, chain, byPurpose, daily, fx, ignored] = data;
  const last = ticks[0];
  const golden = runGolden();
  const gPass = golden.filter((g) => g.pass).length;
  const activeDays = Math.max(1, daily.length);
  const perDay = byPurpose.reduce((s, p) => s + p.cost, 0) / activeDays;
  const pick = (re: RegExp) => h.items.find((i) => re.test(i.name));
  const highlights = [
    { name: "Alpaca Paper Account", item: pick(/paper|alpaca|account/i), okText: "PA* connected · Paper Guard ON" },
    { name: "Gmail IMAP Privacy Filter", item: pick(/^email$|inbox|imap|gmail/i), okText: `${ignored} personal email${ignored === 1 ? "" : "s"} ignored — content not stored` },
    { name: "Account Integrity", item: pick(/reconcil|clean|orphan/i), okText: "Positions reconciled with the broker" },
    { name: "Scheduler", item: pick(/scheduler/i), okText: "1-min cron ticking" },
  ];
  const ids = ticks.map((t) => t.id);
  const steps = ids.length ? await db().select().from(schema.tickSteps).where(inArray(schema.tickSteps.tickId, ids.slice(0, 3))).orderBy(asc(schema.tickSteps.id)) : [];
  return (
    <div className="space-y-5">
      <SourcesHealthTabs active="health" note={last ? `Last cron tick: ${fmtIst(last.startedAt)}${last.finishedAt ? ` · ${((+new Date(last.finishedAt) - +new Date(last.startedAt!)) / 1000).toFixed(1)} s` : ""}` : "No ticks yet"} />
      <section id="health-section" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <article className="card p-5">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div><h2 className="h-card">System Health & Automated Self-Test</h2><p className="text-[12.5px] text-muted">Real checks, not a status light. Anything red shows a banner on every page.</p></div>
            <Badge tone={gPass === golden.length ? "good" : "bad"}>{gPass} / {golden.length} Checks Passing</Badge>
          </header>
          <ul className="mt-3 divide-y divide-line">
            {highlights.map((x) => {
              const ok = x.item ? x.item.ok : null;
              return (
                <li key={x.name} className="flex items-start gap-2.5 py-2.5 text-[13px]">
                  {ok === false ? <XCircle size={15} className="mt-0.5 shrink-0 text-bad" /> : <CheckCircle2 size={15} className={cn("mt-0.5 shrink-0", ok ? "text-good" : "text-faint")} />}
                  <div className="min-w-0"><div className="font-medium">{x.name}</div><div className="break-words text-[12px] text-muted">{ok ? x.okText : x.item?.detail ?? "not checked yet"}</div></div>
                </li>
              );
            })}
          </ul>
          <div className={cn("mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2.5", chain?.verified === false ? "bg-bad-tint text-bad-ink" : "bg-good-tint text-good-ink")}>
            <span className="flex items-center gap-1.5 text-[12.5px] font-medium">{chain?.verified === false ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}SHA-256 audit chain: {chain ? (chain.verified ? `verified · ${chain.entries} entries` : `broken at #${chain.brokenAtSeq}`) : "unavailable"}</span>
            <VerifyChainButton />
          </div>
          <p className="mt-2 text-[11.5px] text-faint">Self-test = the rules golden set run live against the deployed code. <Link href="/selftest" className="underline">See every check</Link>.</p>
        </article>
        <article className="card p-5">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div><h2 className="h-card">Daily AI & Infra Cost Telemetry</h2><p className="mono text-[11.5px] text-muted">{MODEL_ID} · {activeDays} active day{activeDays === 1 ? "" : "s"}</p></div>
            <span className="mono text-[13px] font-semibold">${perDay.toFixed(2)}/day · ₹{Math.round(perDay * fx.rate)}/day</span>
          </header>
          <ul className="mt-3 divide-y divide-line">
            {byPurpose.length === 0 && <li className="py-6 text-center text-[13px] text-muted">No AI calls recorded yet.</li>}
            {byPurpose.slice(0, 7).map((p) => (
              <li key={p.purpose} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                <span>{PURPOSE_LABEL[p.purpose] ?? p.purpose}<span className="mono ml-2 text-[11px] text-faint">{p.calls} calls</span></span>
                <span className="mono">${(p.cost / activeDays).toFixed(3)} / day</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] text-faint">Hosting (Vercel), database (Neon), feeds and email run on free tiers — infra $0. Hard daily ceilings drop the system to rules-only above them. <Link href="/costs" className="underline">Full cost history</Link>.</p>
        </article>
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Items read (24 h)" value={counts.items} />
        <Stat label="Events clustered" value={counts.events} />
        <Stat label="Signals scored" value={counts.scored} />
        <Stat label="Candidates" value={counts.candidates} />
        <Stat label="Best score" value={counts.best.toFixed(0)} />
      </div>
      <Card title="Checks">
        <ul className="divide-y divide-line">
          {h.items.map((i) => (
            <li key={i.name} className="flex items-start gap-3 py-2.5 text-[13.5px]">
              <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${i.ok ? "bg-good" : i.severity === "amber" ? "bg-warn" : "bg-bad"}`} />
              <div className="min-w-0"><div className="font-medium">{i.name}</div><div className="break-words text-[12.5px] text-muted">{i.detail}</div></div>
            </li>
          ))}
        </ul>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Recent ticks" sub="One tick at a time (lease lock); Cloudflare Worker every minute, GitHub Actions every 5 min as backup">
          <table className="tbl-plain">
            <thead><tr><th>#</th><th>Started</th><th>Source</th><th>Status</th><th>Duration</th></tr></thead>
            <tbody>{ticks.map((t) => <tr key={t.id}><td>{t.id}</td><td className="whitespace-nowrap">{fmtIst(t.startedAt)}</td><td>{t.src}</td><td><Chip tone={t.status === "ok" ? "good" : t.status === "error" ? "bad" : t.status === "skipped" ? undefined : "warn"}>{t.status}</Chip></td><td className="tnum">{t.finishedAt ? `${((+new Date(t.finishedAt) - +new Date(t.startedAt!)) / 1000).toFixed(1)} s` : "—"}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card title={last ? `Steps of tick #${last.id}` : "Steps"} sub="Every step is timed and its error recorded">
          <table className="tbl-plain">
            <thead><tr><th>Step</th><th>Status</th><th>ms</th><th>Detail</th></tr></thead>
            <tbody>{steps.filter((s) => s.tickId === last?.id).map((s) => <tr key={s.id}><td>{s.step}</td><td><Chip tone={s.status === "ok" ? "good" : s.status === "error" ? "bad" : undefined}>{s.status}</Chip></td><td className="tnum">{s.ms}</td><td className="max-w-[260px] break-words text-[11.5px] text-muted">{s.error ?? (s.detail ? JSON.stringify(s.detail).slice(0, 160) : "")}</td></tr>)}</tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
