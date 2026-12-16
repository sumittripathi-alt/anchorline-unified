import Link from "next/link";
import { desc, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { allConfigVersions, archivedConfigVersions, currentConfig, flags } from "@/lib/store";
import { EVENT_LABEL } from "@/lib/rules/read";
import { PARAM_LABELS, ABSOLUTES, fmtParam, derived, type ConfigKey } from "@/lib/config/schema";
import { PageHead, Card, Chip, ErrorBox } from "@/components/ui";
import { fmtIst } from "@/lib/time";
import { senderAddress, env } from "@/lib/env";

export const dynamic = "force-dynamic";

type Change = { param: string; before: unknown; after: unknown; quote?: string };

export default async function Conditions({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const showReh = sp.rehearsal === "1";
  let data;
  try { data = await Promise.all([currentConfig(), allConfigVersions(), flags(), archivedConfigVersions()]); } catch (e) { return <ErrorBox what="conditions" error={e} />; }
  const [cur, versions, fl, archive] = data;
  const emailIds = versions.map((v) => v.sourceEmailId).filter((x): x is number => !!x);
  const emails = emailIds.length ? await db().select().from(schema.emailsIn).where(inArray(schema.emailsIn.id, emailIds)) : [];
  const acks = emails.length ? await db().select().from(schema.emailsOut).where(inArray(schema.emailsOut.relatedKey, emails.map((e) => `reply:${e.messageId}`))).orderBy(desc(schema.emailsOut.sentAt)) : [];
  const d = derived(cur.params);
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  return (
    <div className="space-y-5">
      <PageHead title="Conditions" sub={`Pilot conditions change only when Karthik emails ${senderAddress() || "the pilot address"} from ${env("AUTHORIZED_SENDER")}. Each change becomes a new version with the email, the acknowledgement and the effective time. Both books follow the same conditions.`} />
      <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-5">
          <Card title={`In force now: v${cur.version}`} sub={`effective ${fmtIst(cur.effectiveAt)} · ${cur.summary ?? "defaults from the brief"}`}>
            <table className="tbl-plain">
              <tbody>
                {(Object.keys(PARAM_LABELS) as ConfigKey[]).map((k) => (
                  <tr key={k}><td className="text-muted">{PARAM_LABELS[k]}</td><td className="tnum text-right font-medium">{fmtParam(cur.params[k])}</td></tr>
                ))}
                <tr><td className="text-muted">Entry cap per position (derived)</td><td className="tnum text-right">{d.entryCapPct}%</td></tr>
                <tr><td className="text-muted">Trim trigger → target (derived)</td><td className="tnum text-right">{d.trimTriggerPct}% → {d.trimTargetPct}%</td></tr>
              </tbody>
            </table>
          </Card>
          <Card title="Absolutes" sub="No email can change these">
            <ul className="space-y-1.5 text-[13px]">{ABSOLUTES.map((a) => <li key={a}>🔒 {a}</li>)}</ul>
          </Card>
          <Card title="Feature flags" sub="Read-only here. They change only via an authorised email or /admin — a public toggle could let any visitor stop a live autonomous pilot.">
            <div className="flex flex-wrap gap-2">{Object.entries(fl).map(([k, v]) => <Chip key={k} tone={v ? "good" : "bad"}>{k}: {v ? "on" : "off"}</Chip>)}</div>
          </Card>
        </div>
        <div className="space-y-5">
        <Card title="Timeline" sub="Live versions, newest first. Grader-rehearsal versions are kept in a separate archive." action={archive.length ? <Link href={showReh ? "/conditions" : "/conditions?rehearsal=1"} className="chip px-3 py-1.5">{showReh ? "Hide" : "Show"} rehearsal archive ({archive.length})</Link> : undefined}>
          <ol className="relative space-y-4 border-l border-line pl-5">
            {sorted.map((v) => {
              const email = emails.find((e) => e.id === v.sourceEmailId);
              const ack = email ? acks.find((a) => a.relatedKey === `reply:${email.messageId}`) : undefined;
              const changes = (Array.isArray(v.changes) ? v.changes : []) as Change[];
              return (
                <li key={v.version} className="relative">
                  <span className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-card ${v.version === cur.version ? "bg-good" : "bg-line"}`} />
                  <div className="flex flex-wrap items-center gap-2"><b className="display text-[17px]">v{v.version}</b>{v.version === cur.version && <Chip tone="lime">in force</Chip>}{new Date(v.effectiveAt!) > new Date() && <Chip tone="warn">scheduled</Chip>}<span className="text-[12px] text-muted">effective {fmtIst(v.effectiveAt)}</span></div>
                  <div className="mt-1 text-[13.5px]">{v.summary}</div>
                  {changes.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-[12.5px]">
                      {changes.map((c, i) => <li key={i}><span className="text-muted">{PARAM_LABELS[c.param as ConfigKey] ?? c.param}:</span> {fmtParam(c.before)} → <b>{fmtParam(c.after)}</b>{c.quote ? <span className="text-muted"> · “{c.quote}”</span> : null}</li>)}
                    </ul>
                  )}
                  {email && (
                    <div className="mt-2 rounded-xl border border-line bg-card2 p-3 text-[12.5px]">
                      <div><b>Email</b> from {email.fromAddr} · {fmtIst(email.receivedAt)} · <Link className="link" href={`/inbox#e${email.id}`}>“{email.subject}”</Link></div>
                      <div className="mt-1 line-clamp-3 text-muted">{email.latestText?.slice(0, 400)}</div>
                      <div className="mt-1.5"><b>Acknowledgement:</b> {ack ? `${ack.status} · ${fmtIst(ack.sentAt)}` : "pending"}</div>
                    </div>
                  )}
                  {!email && v.version === 1 && <div className="mt-1 text-[12px] text-muted">Defaults taken from the brief and the build spec.</div>}
                  {v.actor === "calibration" && (() => {
                    const ch = (v.changes ?? {}) as { weights?: { type: string; before: number; after: number; n: number }[] };
                    return (
                      <div className="mt-2 rounded-xl border border-line bg-card2 p-3 text-[12.5px]">
                        <div className="mb-1"><b>Event-type weights</b> (90-day replay, n ≥ 15) · <Link className="link" href="/calibration">details</Link></div>
                        <ul className="grid gap-x-4 gap-y-0.5 sm:grid-cols-2">{(ch.weights ?? []).map((w) => <li key={w.type}><span className="text-muted">{EVENT_LABEL[w.type] ?? w.type}:</span> {w.before.toFixed(2)} → <b>{w.after.toFixed(2)}</b> <span className="text-muted">(n {w.n})</span></li>)}</ul>
                      </div>
                    );
                  })()}
                  {!email && v.version > 1 && <div className="mt-1 text-[12px] text-muted">by {v.actor}</div>}
                </li>
              );
            })}
          </ol>
        </Card>
        {showReh && (
          <Card title="Rehearsal archive" sub="Condition versions created by the grader rehearsal (injected test emails). They never applied to live trading decisions and are not part of the live timeline.">
            <ol className="space-y-2.5 text-[13px]">
              {archive.map((a) => (
                <li key={a.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2"><Chip tone="warn">rehearsal</Chip><b>was v{a.originalVersion}</b><span className="text-[12px] text-muted">{a.label} · {fmtIst(a.createdAt)}</span></div>
                  <div className="mt-1">{a.summary}</div>
                </li>
              ))}
            </ol>
          </Card>
        )}
        </div>
      </div>
    </div>
  );
}
