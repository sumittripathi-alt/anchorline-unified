// One identity (R4): send from GMAIL_ADDRESS only. Idempotent by related_key.
import nodemailer, { type Transporter } from "nodemailer";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { env, senderAddress, siteUrl } from "../env";
import { MODEL_ID } from "../ai/client";

let _t: Transporter | null = null;
function transport() {
  if (!_t) {
    _t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: env("GMAIL_ADDRESS"), pass: env("GMAIL_APP_PASSWORD").replace(/\s+/g, "") } });
  }
  return _t;
}

export function footerHtml() {
  return `<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0 12px"/>
<p style="color:#777;font-size:12px;line-height:1.5">Dashboard: <a href="${siteUrl()}">${siteUrl()}</a> · Sent by the Anchorline pilot system from ${senderAddress()} (the same address reads replies) · Model ${MODEL_ID}<br/>
Paper money only. Not investment advice. Conditions change only by Karthik's email to ${senderAddress()}.</p>`;
}
export function footerText() {
  return `\n\n—\nDashboard: ${siteUrl()}\nSent by the Anchorline pilot system from ${senderAddress()} (the same address reads replies).\nPaper money only. Not investment advice.`;
}

export async function sendMail(o: {
  to: string[]; subject: string; html: string; text: string; kind: string; relatedKey: string; bookId?: string | null;
  inReplyTo?: string | null; references?: string | null;
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const ex = (await db().select().from(schema.emailsOut).where(eq(schema.emailsOut.relatedKey, o.relatedKey)))[0];
  if (ex && ex.status === "sent") return { ok: true, skipped: true };
  if (!env("GMAIL_ADDRESS") || !env("GMAIL_APP_PASSWORD")) return { ok: false, error: "Gmail not configured" };
  const to = [...new Set(o.to.filter(Boolean))];
  try {
    const info = await transport().sendMail({
      from: `Anchorline Pilot <${env("GMAIL_ADDRESS")}>`, to: to.join(", "), subject: o.subject, html: o.html, text: o.text,
      ...(o.inReplyTo ? { inReplyTo: o.inReplyTo, references: [o.references, o.inReplyTo].filter(Boolean).join(" ") } : {}),
    });
    const vals = { bookId: o.bookId ?? null, toAddr: to.join(", "), subject: o.subject, kind: o.kind, relatedKey: o.relatedKey, status: "sent", error: null, bodyHtml: o.html, bodyText: o.text, messageId: info.messageId, sentAt: new Date() };
    if (ex) await db().update(schema.emailsOut).set(vals).where(eq(schema.emailsOut.id, ex.id));
    else await db().insert(schema.emailsOut).values(vals).onConflictDoUpdate({ target: schema.emailsOut.relatedKey, set: vals });
    return { ok: true };
  } catch (e) {
    const err = (e as Error).message.slice(0, 400);
    const vals = { bookId: o.bookId ?? null, toAddr: to.join(", "), subject: o.subject, kind: o.kind, relatedKey: o.relatedKey, status: "failed", error: err, bodyHtml: o.html, bodyText: o.text, sentAt: new Date() };
    if (ex) await db().update(schema.emailsOut).set(vals).where(eq(schema.emailsOut.id, ex.id));
    else await db().insert(schema.emailsOut).values(vals).onConflictDoNothing();
    return { ok: false, error: err };
  }
}

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
