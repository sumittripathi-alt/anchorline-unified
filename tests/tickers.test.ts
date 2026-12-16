import { describe, expect, it } from "vitest";
import { ambiguousTickerOk, writtenAsTicker } from "@/lib/rules/tickers";
import { entityCheck } from "@/lib/pipeline/signals";

describe("V3 P0-2 ambiguous tickers (R-U8)", () => {
  it('"Costco shares jump" with no tag → no COST unless the company name matches', () => {
    expect(ambiguousTickerOk("COST", { channel: "prnewswire", text: "Costco shares jump" })).toBe(false);
    expect(ambiguousTickerOk("COST", { channel: "prnewswire", text: "COST shares jump on holiday sales" })).toBe(false);
    expect(ambiguousTickerOk("COST", { channel: "prnewswire", text: "Costco shares jump", companyName: "Costco Wholesale Corporation" })).toBe(true);
  });
  it('"now is the time" → no NOW', () => {
    expect(ambiguousTickerOk("NOW", { channel: "businesswire", text: "NOW is the time to act", companyName: "ServiceNow, Inc." })).toBe(false);
    expect(entityCheck("NOW", "ServiceNow, Inc.", "NOW is the time", "")).toBe(false);
  });
  it('"(NYSE: CAT) beats" → CAT', () => {
    expect(writtenAsTicker("CAT", "Caterpillar (NYSE: CAT) beats estimates")).toBe(true);
    expect(ambiguousTickerOk("CAT", { channel: "prnewswire", text: "(NYSE: CAT) beats estimates" })).toBe(true);
    expect(writtenAsTicker("NOW", "shares of $NOW rose")).toBe(true);
    expect(writtenAsTicker("NOW", "NYSE:NOW rose")).toBe(true);
  });
  it("feed-tagged symbols count; unambiguous tickers are untouched", () => {
    expect(ambiguousTickerOk("F", { channel: "benzinga", text: "Ford recalls trucks" })).toBe(true);
    expect(ambiguousTickerOk("AAPL", { channel: "prnewswire", text: "anything" })).toBe(true);
  });
});
