// R3/R6: poll INBOX, [Gmail]/Spam and [Gmail]/All Mail every 2 minutes; store before processing.
// P0-2: every message is sorted (authorised / pilot / personal — lib/inbox/privacy.ts) BEFORE anything is stored.
// Messages are read with BODY.PEEK (imapflow's `source` fetch), so nothing is ever marked as read. Personal mail is
// never moved out of Spam and never labelled; only authorised and pilot mail gets the Gmail label "Anchorline".
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { isNotNull } from "drizzle-orm";
import { db, schema } from "../db/client";
import { env } from "../env";
import { kvGet, kvSet } from "../store";
import { classifyInbound, normId, personalRow } from "./privacy";

export const PILOT_LABEL = "Anchorline";

async function sentMessageIds(): Promise<Set<string>> {
  const rows = await db().select({ m: schema.emailsOut.messageId }).from(schema.emailsOut).where(isNotNull(schema.emailsOut.messageId));
  return new Set(rows.map((r) => normId(r.m as string)));
}

export function stripQuoted(text: string) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^On .{5,200}wrote:\s*$/.test(l.trim())) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(l.trim())) break;
    if (/^From:\s.+/.test(l.trim()) && out.length > 0 && /^(Sent|Date):/m.test(lines.slice(lines.indexOf(l), lines.indexOf(l) + 4).join("\n"))) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

export async function pollInbox(): Promise<{ stored: number; personal: number; folders: Record<string, number>; error?: string }> {
  const user = env("GMAIL_ADDRESS"); const pass = env("GMAIL_APP_PASSWORD").replace(/\s+/g, "");
  if (!user || !pass) return { stored: 0, personal: 0, folders: {}, error: "Gmail not configured" };
  const ctx = { authorizedSender: env("AUTHORIZED_SENDER"), sentIds: await sentMessageIds() };
  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 20000 });
  const folders: Record<string, number> = {};
  let stored = 0; let personal = 0;
  await client.connect();
  try {
    for (const folder of ["INBOX", "[Gmail]/Spam", "[Gmail]/All Mail"]) {
      let lock;
      try { lock = await client.getMailboxLock(folder); } catch { continue; }
      try {
        const since = new Date(Date.now() - 4 * 86400_000);
        const cursorKey = `imap:${folder}:uid`;
        const last = (await kvGet<number>(cursorKey))?.value ?? 0;
        const uids = (await client.search({ since }, { uid: true })) || [];
        const fresh = (uids as number[]).filter((u) => u > last).slice(-40);
        let maxUid = last;
        const toMove: number[] = []; const toLabel: number[] = [];
        for (const uid of fresh) {
          maxUid = Math.max(maxUid, uid);
          const msg = await client.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
          if (!msg || !msg.source) continue;
          const p = await simpleParser(msg.source as Buffer);
          const from = p.from?.value?.[0];
          const fromAddr = (from?.address || "").toLowerCase();
          if (fromAddr === user.toLowerCase()) continue; // our own sent mail (All Mail)
          const messageId = p.messageId || `uid-${folder}-${uid}`;
          const text = p.text || (p.html ? String(p.html).replace(/<[^>]+>/g, " ") : "");
          const references = Array.isArray(p.references) ? p.references.join(" ") : p.references || null;
          const cls = classifyInbound({ fromAddr, fromName: from?.name || null, subject: p.subject || null, text, inReplyTo: p.inReplyTo || null, references }, ctx);
          if (cls === "personal") {
            // hash, time, folder, kind — nothing else is kept; the parsed message is dropped here
            const r = await db().insert(schema.emailsIn).values(personalRow(messageId, p.date || new Date(), folder)).onConflictDoNothing().returning({ id: schema.emailsIn.id });
            if (r.length) personal++;
            continue;
          }
          const authRes = [p.headers.get("authentication-results"), p.headers.get("arc-authentication-results")].flat().filter(Boolean).map(String).join(" | ");
          const r = await db().insert(schema.emailsIn).values({
            messageId, fromAddr, fromName: from?.name || null, toAddr: (Array.isArray(p.to) ? p.to.map((x) => x.text).join(", ") : p.to?.text) || null,
            subject: p.subject || "(no subject)", receivedAt: p.date || new Date(), folder, authResults: authRes.slice(0, 2000),
            bodyText: text.slice(0, 20000), latestText: stripQuoted(text).slice(0, 8000), inReplyTo: p.inReplyTo || null, references,
            attachments: (p.attachments || []).map((a) => a.filename || "attachment"),
            rehearsal: /\[REHEARSAL\]/i.test(p.subject || ""), status: "new",
          }).onConflictDoNothing().returning({ id: schema.emailsIn.id });
          if (r.length) { stored++; folders[folder] = (folders[folder] || 0) + 1; }
          toLabel.push(uid);
          if (folder === "[Gmail]/Spam") toMove.push(uid); // only authorised / pilot mail leaves Spam
        }
        if (toLabel.length) { try { await client.messageFlagsAdd(toLabel.join(","), [PILOT_LABEL], { uid: true, useLabels: true }); } catch { /* best effort */ } }
        if (toMove.length) { try { await client.messageMove(toMove.join(","), "INBOX", { uid: true }); } catch { /* best effort */ } }
        await kvSet(cursorKey, maxUid);
      } finally { lock.release(); }
    }
  } finally { await client.logout().catch(() => {}); }
  return { stored, personal, folders };
}
