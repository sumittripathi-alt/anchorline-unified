// P0-2 one-off: re-sort every stored inbound email with the privacy filter and replace each personal one with the
// hash-only row (SHA-256 of Message-ID, received time, folder, kind). Rehearsal rows are kept untouched.
// Also scrubs the sender address from audit_log entries about those emails.
//   npx tsx scripts/privacy-purge.ts            → dry run: counts only, prints no sender/subject/body
//   npx tsx scripts/privacy-purge.ts --apply    → do it
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

async function main() {
  const apply = process.argv.includes("--apply");
  const { db, schema } = await import("../lib/db/client");
  const { env } = await import("../lib/env");
  const { and, eq, inArray, isNotNull, ne, sql } = await import("drizzle-orm");
  const { classifyInbound, normId, personalRow, PERSONAL_STATUS } = await import("../lib/inbox/privacy");

  const sent = await db().select({ m: schema.emailsOut.messageId }).from(schema.emailsOut).where(isNotNull(schema.emailsOut.messageId));
  const ctx = { authorizedSender: env("AUTHORIZED_SENDER"), sentIds: new Set(sent.map((r) => normId(r.m as string))) };

  const rows = await db().select().from(schema.emailsIn).where(and(eq(schema.emailsIn.rehearsal, false), ne(schema.emailsIn.status, PERSONAL_STATUS)));
  const rehearsal = (await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(eq(schema.emailsIn.rehearsal, true)))[0].c;
  const by = { authorised: 0, pilot: 0, personal: 0 };
  const personal: typeof rows = [];
  for (const r of rows) {
    const cls = classifyInbound({ fromAddr: r.fromAddr, fromName: r.fromName, subject: r.subject, text: r.bodyText ?? r.latestText, inReplyTo: r.inReplyTo, references: r.references }, ctx);
    by[cls]++;
    if (cls === "personal") personal.push(r);
  }
  const addrs = [...new Set(personal.map((r) => (r.fromAddr || "").toLowerCase()).filter(Boolean))];
  const auditHits = personal.length ? await db().select({ id: schema.auditLog.id }).from(schema.auditLog)
    .where(and(eq(schema.auditLog.actor, "inbox"), sql`(${schema.auditLog.detail}->>'id')::int = ANY(${`{${personal.map((r) => r.id).join(",")}}`}::int[])`)) : [];
  let outHits = 0;
  for (const a of addrs) outHits += Number((await db().select({ c: sql<number>`count(*)` }).from(schema.emailsOut).where(sql`position(${a} in lower(coalesce(${schema.emailsOut.bodyHtml},'') || coalesce(${schema.emailsOut.bodyText},''))) > 0`))[0].c);

  console.log(JSON.stringify({ mode: apply ? "APPLY" : "dry-run", nonRehearsalRows: rows.length, rehearsalRowsKept: Number(rehearsal), ...by, auditEntriesToScrub: auditHits.length, sentEmailsMentioningAPersonalSender: outHits }, null, 2));
  if (!apply || !personal.length) return;

  // redact personal senders/subjects from stored copies of already-sent emails (the 15 Dec report predates the filter)
  const needles = [...new Set(personal.flatMap((r) => [r.fromAddr, r.fromName, r.subject]).filter((x): x is string => !!x && x.trim().length >= 6 && x !== "(no subject)"))]
    .sort((a, b) => b.length - a.length);
  const escRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const htmlEsc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  let outRedacted = 0;
  for (const o of await db().select().from(schema.emailsOut)) {
    let h = o.bodyHtml ?? ""; let t = o.bodyText ?? "";
    for (const n of needles) for (const v of [n, htmlEsc(n)]) { const re = new RegExp(escRe(v), "gi"); h = h.replace(re, "[personal — redacted]"); t = t.replace(re, "[personal — redacted]"); }
    if (h !== (o.bodyHtml ?? "") || t !== (o.bodyText ?? "")) { await db().update(schema.emailsOut).set({ bodyHtml: h, bodyText: t }).where(eq(schema.emailsOut.id, o.id)); outRedacted++; }
  }

  let replaced = 0;
  for (const r of personal) {
    await db().delete(schema.emailsIn).where(eq(schema.emailsIn.id, r.id));
    await db().insert(schema.emailsIn).values(personalRow(r.messageId, r.receivedAt ?? r.createdAt ?? new Date(), r.folder ?? "INBOX")).onConflictDoNothing();
    replaced++;
  }
  if (auditHits.length) await db().update(schema.auditLog).set({ detail: { scrubbed: "personal email (P0-2)" } }).where(inArray(schema.auditLog.id, auditHits.map((a) => a.id)));
  const left = await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(eq(schema.emailsIn.status, PERSONAL_STATUS));
  const leak = await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(and(eq(schema.emailsIn.status, PERSONAL_STATUS), sql`(${schema.emailsIn.fromAddr} IS NOT NULL OR ${schema.emailsIn.subject} IS NOT NULL OR ${schema.emailsIn.bodyText} IS NOT NULL OR ${schema.emailsIn.latestText} IS NOT NULL OR ${schema.emailsIn.fromName} IS NOT NULL)`));
  console.log(JSON.stringify({ replacedWithHashRows: replaced, personalRowsNow: Number(left[0].c), personalRowsWithAnyContent: Number(leak[0].c), auditScrubbed: auditHits.length, sentCopiesRedacted: outRedacted }, null, 2));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
