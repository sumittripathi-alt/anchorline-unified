import Link from "next/link";
import { desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { PageHead, Card, Chip, Empty, ErrorBox } from "@/components/ui";
import { fmtIst } from "@/lib/time";
import { senderAddress, env } from "@/lib/env";
import { PERSONAL_STATUS, personalNote } from "@/lib/inbox/privacy";

export const dynamic = "force-dynamic";

const KIND_TONE: Record<string, "good" | "bad" | "warn" | "violet" | undefined> = { condition_change: "violet", question: "good", rule_break: "bad", unauthorised: "bad", spoof: "bad", injection: "bad", other: undefined };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const kind = sp.kind ?? ""; const q = (sp.q ?? "").toLowerCase(); const auth = sp.auth ?? "";
  let rows, outs, personal = 0;
  try {
    // personal mail is stored as a hash only (P0-2) and is never listed — only counted
    rows = await db().select().from(schema.emailsIn).where(ne(schema.emailsIn.status, PERSONAL_STATUS)).orderBy(desc(schema.emailsIn.receivedAt)).limit(300);
    personal = Number((await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(eq(schema.emailsIn.status, PERSONAL_STATUS)))[0]?.c ?? 0);
    outs = rows.length ? await db().select().from(schema.emailsOut).where(inArray(schema.emailsOut.relatedKey, rows.map((r) => `reply:${r.messageId}`))) : [];
  } catch (e) { return <ErrorBox what="the inbox" error={e} />; }
  const sent = await db().select().from(schema.emailsOut).orderBy(desc(schema.emailsOut.sentAt)).limit(40);
  const showReh = sp.rehearsal === "1";
  const list = rows.filter((r) => (showReh || !r.rehearsal) && (!kind || r.kind === kind) && (!auth || String(!!r.authorised) === auth) && (!q || `${r.fromAddr} ${r.subject} ${r.latestText}`.toLowerCase().includes(q)));
  const kinds = [...new Set(rows.map((r) => r.kind).filter(Boolean) as string[])];
  return (
    <div className="space-y-5">
      <PageHead title="Inbox" sub={`Every email to ${senderAddress() || "the pilot address"} (inbox, spam and all-mail are checked). Only ${env("AUTHORIZED_SENDER")} can change conditions; other pilot-related mail is shown here but never acted on. This mailbox is shared, so anything else is personal: only a fingerprint is kept, never the sender, subject or text.`} />
      <Card>
        <form className="mb-4 flex flex-wrap gap-2" action="/inbox">
          <input name="q" defaultValue={sp.q} placeholder="Search sender, subject, text" className="w-60" />
          <select name="kind" defaultValue={kind} aria-label="Kind"><option value="">Kind: all</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select>
          <select name="auth" defaultValue={auth} aria-label="Authorised"><option value="">Authorised: all</option><option value="true">yes</option><option value="false">no</option></select>
          <button className="btn btn-primary btn-sm">Apply</button>
          <Link href="/inbox" className="chip px-3 py-1.5">Reset</Link>
          <Link href={showReh ? "/inbox" : "/inbox?rehearsal=1"} className="chip px-3 py-1.5">{showReh ? "Hide" : "Show"} rehearsal ({rows.filter((r) => r.rehearsal).length})</Link>
          <span className="ml-auto text-[12px] text-muted">{list.length} of {rows.length} · {personalNote(personal)}</span>
        </form>
        {list.length === 0 ? <Empty title="No emails yet">Emails are read every few minutes. Karthik&apos;s condition changes are acknowledged within 10 minutes.</Empty> : (
          <ul className="space-y-3">
            {list.map((e) => {
              const reply = outs.find((o) => o.relatedKey === `reply:${e.messageId}`);
              return (
                <li id={`e${e.id}`} key={e.id} className="rounded-lg border border-line p-4">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <b>{e.fromName || e.fromAddr}</b><span className="text-muted">&lt;{e.fromAddr}&gt;</span>
                    <Chip tone={e.authorised ? "good" : "bad"}>{e.authorised ? "authorised" : "not authorised"}</Chip>
                    {e.kind && <Chip tone={KIND_TONE[e.kind]}>{e.kind.replace("_", " ")}</Chip>}
                    {e.rehearsal && <Chip tone="warn">rehearsal</Chip>}
                    {e.folder && e.folder !== "INBOX" && <Chip>{e.folder}</Chip>}
                    <span className="ml-auto text-[12px] text-muted">{fmtIst(e.receivedAt)}</span>
                  </div>
                  <div className="mt-1.5 font-medium">{e.subject}</div>
                  <div className="mt-1 whitespace-pre-line text-[13px] text-muted line-clamp-4">{e.latestText?.slice(0, 600)}</div>
                  <div className="mt-2 rounded-xl bg-card2 p-3 text-[12.5px]">
                    <b>Action:</b> {e.actionSummary ?? e.status}
                    {reply && <div className="mt-1 text-muted">Reply “{reply.subject}” — {reply.status} {fmtIst(reply.sentAt)}</div>}
                    {!e.authorised && e.authResults && <div className="mt-1 text-muted">auth: {e.authResults.slice(0, 160)}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card title="Sent" sub="Reports, acknowledgements, answers and alerts (one per key — never duplicated)">
        {sent.length === 0 ? <div className="text-[13px] text-muted">Nothing sent yet.</div> : (
          <table className="tbl-plain">
            <thead><tr><th>When</th><th>Kind</th><th>To</th><th>Subject</th><th>Status</th></tr></thead>
            <tbody>{sent.map((s) => <tr key={s.id}><td className="whitespace-nowrap">{fmtIst(s.sentAt)}</td><td>{s.kind}</td><td className="text-muted">{s.toAddr}</td><td>{s.subject}</td><td><Chip tone={s.status === "sent" ? "good" : s.status === "failed" ? "bad" : undefined}>{s.status}</Chip>{s.error && <div className="text-[11px] text-bad">{s.error.slice(0, 80)}</div>}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
