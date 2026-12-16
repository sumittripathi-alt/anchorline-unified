import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeChanges } from "@/lib/inbox/process";

const ch = (param: string, value: unknown, effective_from: string | null = null, quote = "q") => ({ param, op: "set" as const, value: value as never, applies_to_existing: null, effective_from, quote });

describe("email date normalisation (model output is never trusted for calendars)", () => {
  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-15T17:30:00Z")); }); // Tue 12:30 ET
  afterAll(() => vi.useRealTimers());

  it("moves a wrong-year pilot end date into the current year", async () => {
    const r = await normalizeChanges([ch("pilot_end_date", "2020-12-31")], "Extend the pilot to 31 December.");
    expect(r.changes[0].value).toBe("2026-12-31");
  });
  it("caps a close-out at 15 minutes before the close and fixes the year", async () => {
    const r = await normalizeChanges([ch("flatten_all_by", "2020-12-17T16:00:00-05:00")], "Close everything by Thursday's close.");
    expect(new Date(r.changes[0].value as string).toISOString()).toBe("2026-12-17T20:45:00.000Z");
  });
  it("drops a close-out time that is already past instead of flattening at once", async () => {
    const r = await normalizeChanges([ch("flatten_all_by", "2026-12-15T10:45:00-05:00")], "Close everything by 10:45.");
    expect(r.changes.find((c) => c.param === "flatten_all_by")).toBeUndefined();
    expect(r.notes.join(" ")).toMatch(/already past/);
  });
  it("turns a future pause into a paused_from window and covers the named weekday", async () => {
    const r = await normalizeChanges([ch("trading_paused", true, "2026-12-16T05:00:00Z", "Pause all new trades tomorrow (Thursday)"), ch("paused_until", "2026-12-17T04:59:00Z", null, "Pause all new trades tomorrow (Thursday)")], "Pause all new trades tomorrow (Thursday).");
    const pause = r.changes.find((c) => c.param === "trading_paused")!;
    expect(pause.effective_from).toBeNull();
    const from = r.changes.find((c) => c.param === "paused_from")!.value as string;
    const until = r.changes.find((c) => c.param === "paused_until")!.value as string;
    expect(new Date(from).getTime()).toBeLessThanOrEqual(new Date("2026-12-17T05:00:00Z").getTime());
    expect(new Date(until).getTime()).toBeGreaterThanOrEqual(new Date("2026-12-18T04:58:00Z").getTime());
    expect(r.notes.join(" ")).toMatch(/confirm/);
  });
});

import { resolveDateRef, tradingDayOnOrAfter } from "@/lib/inbox/dates";

// P0-4: the email's words + the exchange calendar decide the date, not the model
const CAL = [
  { date: "2026-12-15", close: "16:00" }, { date: "2026-12-16", close: "16:00" }, { date: "2026-12-17", close: "16:00" }, { date: "2026-12-18", close: "16:00" },
  { date: "2026-12-21", close: "16:00" }, { date: "2026-12-22", close: "16:00" }, { date: "2026-12-23", close: "16:00" }, { date: "2026-12-24", close: "13:00" },
  { date: "2026-12-28", close: "16:00" },
];

describe("P0-4 date parsing", () => {
  afterAll(() => vi.useRealTimers());

  it("1 · a weekday in the email overrides a wrong day from the model", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-15T17:30:00Z")); // Tue
    const r = await normalizeChanges([ch("flatten_all_by", "2026-12-18T15:45:00-05:00")], "Close everything by Thursday's close.", CAL);
    expect(new Date(r.changes[0].value as string).toISOString()).toBe("2026-12-17T20:45:00.000Z");
    const p = await normalizeChanges([ch("trading_paused", true, null, "Pause new trades on Thursday"), ch("paused_until", "2026-12-19T04:59:00Z", null, "Pause new trades on Thursday")], "Pause new trades on Thursday.", CAL);
    expect(p.changes.find((c) => c.param === "paused_from")!.value).toBe("2026-12-17T05:00:00.000Z");
    expect(p.changes.find((c) => c.param === "paused_until")!.value).toBe("2026-12-18T04:59:00.000Z");
  });

  it("2 · an explicit date without a year is this year, or next year once past", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-15T17:30:00Z"));
    const r = await normalizeChanges([ch("pilot_end_date", "2026-01-31")], "Please extend the pilot until December 31st.", CAL);
    expect(r.changes[0].value).toBe("2026-12-31");
    expect(resolveDateRef("run it until 5 January", "2026-12-15")).toEqual({ date: "2027-01-05", how: "explicit" });
    expect(resolveDateRef("extend to Dec 31, 2026", "2026-12-15")?.date).toBe("2026-12-31");
    expect(resolveDateRef("pause tomorrow (Thursday)", "2026-12-15")?.conflict).toMatch(/tomorrow/);
  });

  it("3 · a close on a weekend rolls to the next trading day; half-days use the early close", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-18T15:00:00Z")); // Fri 10:00 ET
    const r = await normalizeChanges([ch("flatten_all_by", "2026-12-19T15:45:00-05:00")], "Close everything by tomorrow's close.", CAL);
    expect(new Date(r.changes[0].value as string).toISOString()).toBe("2026-12-21T20:45:00.000Z"); // Mon 15:45 ET
    expect(r.notes.join(" ")).toMatch(/not a trading day/);
    const h = await normalizeChanges([ch("flatten_all_by", "2026-12-24T15:45:00-05:00")], "Close everything by the close on 24 December.", CAL);
    expect(new Date(h.changes[0].value as string).toISOString()).toBe("2026-12-24T17:45:00.000Z"); // 12:45 ET half-day
    expect(tradingDayOnOrAfter("2026-12-26", CAL)).toBe("2026-12-28");
  });
});

import { summarizeChanges } from "@/lib/inbox/process";
import { shortText } from "@/lib/fmt";
describe("P1-5 text", () => {
  it("a pause and its window are one line, not three", () => {
    const l = summarizeChanges([{ param: "trading_paused", before: false, after: true }, { param: "paused_until", before: null, after: "2026-12-18T04:59:00Z" }, { param: "paused_from", before: null, after: "2026-12-17T05:00:00Z" }], (x) => x.slice(0, 10));
    expect(l).toHaveLength(1);
    expect(l[0]).toBe("New entries paused: no → yes (from 2026-12-17 until 2026-12-18)");
  });
  it("badge text never leaves a parenthesis open", () => {
    const t = shortText("Calibration (16 Dec): event-type weights from a 90-day rules-only replay (guidance_raise 0.9→0.98, buyback 0.5→0.89)", 60);
    expect((t.match(/\(/g) ?? []).length).toBe((t.match(/\)/g) ?? []).length);
    expect(t.endsWith("…")).toBe(true);
  });
});
