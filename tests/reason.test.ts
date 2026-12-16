import { describe, expect, it } from "vitest";
import { entryReason, reasonGate } from "@/lib/rules/reason";

const url = "https://www.prnewswire.com/news-releases/acme-raises-guidance-302000000.html";
const quote = "Acme raises full-year revenue guidance to $1.2 billion.";
const base = { ticker: "ACME", headline: "Acme raises guidance", source: "prnewswire", score: 72.4, band: "full", sizePct: 4.8, stopPct: 3.1, sellBy: "Mon, Dec 21, 3:45 PM ET", url, quote };

describe("V3 P0-7 written-reason gate (R-17)", () => {
  it("the pre-entry reason passes: ≥ 80 characters with the URL and the verified quote", () => {
    const r = entryReason(base);
    expect(r.length).toBeGreaterThanOrEqual(80);
    expect(reasonGate(r, url, quote)).toBeNull();
  });
  it("rejects: too short, no URL, no quote, reason missing the URL or the quote", () => {
    expect(reasonGate(`Short. ${url} "${quote}"`.slice(0, 70), url, quote)).toMatch(/characters|URL|quote/);
    expect(reasonGate(entryReason({ ...base, url: null }), null, quote)).toBe("no checkable event URL");
    expect(reasonGate(entryReason({ ...base, quote: null }), url, null)).toBe("no verified key quote");
    expect(reasonGate("x".repeat(120) + ` "${quote}"`, url, quote)).toMatch(/URL/);
    expect(reasonGate("x".repeat(120) + ` ${url}`, url, quote)).toMatch(/quote/);
  });
});
