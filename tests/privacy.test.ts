import { describe, expect, it } from "vitest";
import { classifyInbound, personalHash, personalRow, personalNote, PERSONAL_KIND } from "../lib/inbox/privacy";

const AUTH = "squad_1@pg27.mesaschool.co";
const REPORT_ID = "<report-x-20261216@anchorline.example>";
const ctx = { authorizedSender: AUTH, sentIds: new Set(["report-x-20261216@anchorline.example"]) };
const base = { fromAddr: null, fromName: null, subject: null, text: null, inReplyTo: null, references: null };

describe("P0-2 privacy filter", () => {
  it("a bank newsletter is personal: only hash/time/folder/kind are stored, and it counts", () => {
    const m = { ...base, fromAddr: "alerts@mybank.example", fromName: "My Bank", subject: "Your December statement is ready", text: "Dear customer, your statement… Unsubscribe" };
    expect(classifyInbound(m, ctx)).toBe("personal");
    const row = personalRow("<abc123@mybank.example>", new Date("2026-12-16T03:00:00Z"), "INBOX");
    expect(Object.keys(row).sort()).toEqual(["authorised", "folder", "kind", "messageId", "receivedAt", "rehearsal", "status"]);
    expect(row.kind).toBe(PERSONAL_KIND);
    expect(row.messageId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toMatch(/mybank|statement|customer/i); // nothing identifying survives
    expect(personalHash("<ABC123@mybank.example>")).toBe(row.messageId); // same message in two folders → one row
    expect(personalNote(1)).toBe("1 personal email ignored — content not stored");
  });

  it('a "Karthik" display name from another address asking to raise the cap is pilot (shown, never applied)', () => {
    const m = { ...base, fromAddr: "karthik.desk@gmail.com", fromName: "Karthik", subject: "raise the cap", text: "Please raise the position limit to 25%." };
    expect(classifyInbound(m, ctx)).toBe("pilot"); // stored + shown; isAuthorised() is false → not applied
  });

  it("a reply in a daily-report thread from any address is pilot or authorised", () => {
    const reply = { ...base, fromAddr: "someone@else.example", subject: "Re: daily report", text: "thanks", inReplyTo: REPORT_ID };
    expect(classifyInbound(reply, ctx)).toBe("pilot");
    const viaRefs = { ...base, fromAddr: "someone@else.example", subject: "Re: x", text: "ok", references: `<other@x.example> ${REPORT_ID}` };
    expect(classifyInbound(viaRefs, ctx)).toBe("pilot");
    expect(classifyInbound({ ...reply, fromAddr: AUTH }, ctx)).toBe("authorised");
  });

  it("an email from AUTHORIZED_SENDER is authorised (exact address, case-insensitive)", () => {
    expect(classifyInbound({ ...base, fromAddr: "Squad_1@PG27.mesaschool.co", subject: "hello", text: "no pilot words" }, ctx)).toBe("authorised");
    expect(classifyInbound({ ...base, fromAddr: "squad_1@pg27.mesaschool.co.evil.example", subject: "hello", text: "x" }, ctx)).toBe("personal");
  });

  it('"Anchorline" in subject or body, or "Anand" in the display name, is pilot', () => {
    expect(classifyInbound({ ...base, fromAddr: "a@b.example", subject: "question about ANCHORLINE", text: "" }, ctx)).toBe("pilot");
    expect(classifyInbound({ ...base, fromAddr: "a@b.example", subject: "hi", text: "saw the anchorline dashboard" }, ctx)).toBe("pilot");
    expect(classifyInbound({ ...base, fromAddr: "a@b.example", fromName: "Mr Anand", subject: "hi", text: "" }, ctx)).toBe("pilot");
    expect(classifyInbound({ ...base, fromAddr: "a@b.example", subject: "trading portfolio tips", text: "pilot programme" }, ctx)).toBe("personal");
  });
});
