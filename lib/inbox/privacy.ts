// P0-2 privacy filter. A dedicated mailbox couldn't be created, so the pilot shares one Gmail with personal mail.
// Every inbound email is sorted BEFORE anything is stored:
//   authorised — exactly AUTHORIZED_SENDER (case-insensitive) → full processing.
//   pilot      — anyone else, but about the pilot → stored and shown on Inbox as unauthorised, never acted on.
//   personal   — everything else → only a SHA-256 of the Message-ID, received time, folder and kind are stored.
//                No sender, subject or body is kept, sent to AI or shown — Inbox and Health show a count only.
import { createHash } from "node:crypto";

export type MailClass = "authorised" | "pilot" | "personal";
export const PERSONAL_KIND = "personal (not shown)";
export const PERSONAL_STATUS = "personal";

export type Inbound = {
  fromAddr: string | null; fromName: string | null; subject: string | null; text: string | null;
  inReplyTo: string | null; references: string | null;
};

/** Normalise a Message-ID for comparison: strip angle brackets, lowercase. */
export const normId = (id: string) => id.trim().replace(/^<|>$/g, "").toLowerCase();

/** Every Message-ID an email says it replies to (In-Reply-To + References). */
export function threadIds(m: Pick<Inbound, "inReplyTo" | "references">): string[] {
  return `${m.inReplyTo ?? ""} ${m.references ?? ""}`.split(/[\s,]+/).filter((x) => x.includes("@")).map(normId);
}

export function classifyInbound(m: Inbound, ctx: { authorizedSender: string; sentIds: Set<string> }): MailClass {
  const from = (m.fromAddr ?? "").trim().toLowerCase();
  if (ctx.authorizedSender && from === ctx.authorizedSender.trim().toLowerCase()) return "authorised";
  if (threadIds(m).some((id) => ctx.sentIds.has(id))) return "pilot"; // a reply in one of our threads
  if (/anchorline/i.test(`${m.subject ?? ""}\n${m.text ?? ""}`)) return "pilot";
  if (/karthik|anand/i.test(m.fromName ?? "")) return "pilot";
  return "personal";
}

export const personalHash = (messageId: string) => "sha256:" + createHash("sha256").update(normId(messageId)).digest("hex");

/** The only row ever written for a personal email. Nothing else about it leaves the IMAP session. */
export function personalRow(messageId: string, receivedAt: Date, folder: string) {
  return { messageId: personalHash(messageId), receivedAt, folder, kind: PERSONAL_KIND, status: PERSONAL_STATUS, authorised: false, rehearsal: false };
}

export const personalNote = (n: number) => `${n} personal email${n === 1 ? "" : "s"} ignored — content not stored`;
