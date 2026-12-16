import { describe, it, expect } from "vitest";
import { parse13dAtom, pair13d, parseTreasuryXml, latestValue, ctUrl } from "../lib/sources/extra";
import { rulesRead, POSITIVE_TYPES, DEFAULT_WEIGHTS } from "../lib/rules/read";
import { HORIZON_DEFAULT } from "../lib/rules/horizon";

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title>SCHEDULE 13D - Acme Widgets Inc (0000123456) (Subject)</title><link href="https://www.sec.gov/Archives/edgar/data/123456/000111-index.htm"/><updated>2026-12-16T09:31:00-05:00</updated></entry>
<entry><title>SCHEDULE 13D - Starboard Value LP (0001517137) (Filed by)</title><link href="https://www.sec.gov/Archives/edgar/data/123456/000111-index.htm"/><updated>2026-12-16T09:31:00-05:00</updated></entry>
<entry><title>SCHEDULE 13D/A - Beta Corp (0000999999) (Subject)</title><link href="https://www.sec.gov/Archives/edgar/data/999999/000222-index.htm"/><updated>2026-12-16T09:40:00-05:00</updated></entry>
<entry><title>SC 13D - Gamma Holdings (0000888888) (Subject)</title><link href="https://www.sec.gov/Archives/edgar/data/888888/000333-index.htm"/><updated>2026-12-16T10:00:00-05:00</updated></entry>
</feed>`;

describe("SEC Schedule 13D", () => {
  it("parses both form spellings and pairs subject with filer; skips amendments", () => {
    const rows = parse13dAtom(ATOM);
    expect(rows).toHaveLength(4);
    const pairs = pair13d(rows);
    expect(pairs.map((p) => p.subject.cik)).toEqual(["123456", "888888"]);
    expect(pairs[0].filer).toBe("Starboard Value LP");
    expect(pairs[1].filer).toBe("an investor");
  });
  it("classifies as activist_stake, positive, multi-day, weighted", () => {
    const r = rulesRead({ channel: "sec_13d", headline: "Starboard Value LP discloses an activist stake of more than 5% in Acme Widgets Inc (Schedule 13D)", body: "", tickers: ["ACME"] });
    expect(r.event_type).toBe("activist_stake");
    expect(r.direction).toBe("positive");
    expect((POSITIVE_TYPES as readonly string[]).includes("activist_stake")).toBe(true);
    expect(DEFAULT_WEIGHTS.activist_stake).toBe(0.6);
    expect(HORIZON_DEFAULT.activist_stake).toBe("MULTI_DAY");
  });
});

describe("US Treasury yield curve", () => {
  it("reads the latest row and its tenors", () => {
    const xmlBody = `<feed xmlns:m="m" xmlns:d="d"><entry><content><m:properties><d:NEW_DATE>2026-12-14T00:00:00</d:NEW_DATE><d:BC_3MONTH>3.90</d:BC_3MONTH><d:BC_2YEAR>3.60</d:BC_2YEAR><d:BC_10YEAR>4.10</d:BC_10YEAR><d:BC_30YEAR>4.60</d:BC_30YEAR></m:properties></content></entry>
<entry><content><m:properties><d:NEW_DATE>2026-12-15T00:00:00</d:NEW_DATE><d:BC_3MONTH>3.88</d:BC_3MONTH><d:BC_2YEAR>3.55</d:BC_2YEAR><d:BC_10YEAR>4.05</d:BC_10YEAR><d:BC_30YEAR>4.58</d:BC_30YEAR></m:properties></content></entry></feed>`;
    const rows = parseTreasuryXml(xmlBody);
    expect(rows.map((r) => r.date)).toEqual(["2026-12-14", "2026-12-15"]);
    expect(rows[1]).toMatchObject({ y2: 3.55, y10: 4.05 });
  });
});

describe("SEC XBRL fundamentals", () => {
  it("takes the most recent 10-K/10-Q value and ignores other forms", () => {
    const v = latestValue({ units: { USD: [
      { end: "2025-12-31", val: 100, form: "10-K" }, { end: "2026-09-30", val: 130, form: "10-Q" }, { end: "2026-11-30", val: 999, form: "8-K" },
    ] } });
    expect(v).toEqual({ end: "2026-09-30", val: 130 });
    expect(latestValue({ units: {} })).toBeNull();
  });
});

describe("ClinicalTrials.gov query", () => {
  it("asks only for stopped industry Phase 2/3 trials updated since the date", () => {
    const u = decodeURIComponent(ctUrl("2026-12-13"));
    expect(u).toContain("filter.overallStatus=TERMINATED|SUSPENDED|WITHDRAWN");
    expect(u).toContain("AREA[LeadSponsorClass]INDUSTRY");
    expect(u).toContain("AREA[LastUpdatePostDate]RANGE[2026-12-13,MAX]");
  });
});

import { fmpSurprise } from "../lib/sources/extra";
describe("FMP EPS surprise", () => {
  it("uses the latest reported quarter and computes surprise %", () => {
    expect(fmpSurprise([
      { date: "2027-01-28", epsActual: null, epsEstimated: 2.1 },
      { date: "2026-10-30", epsActual: 1.65, epsEstimated: 1.5 },
      { date: "2026-07-31", epsActual: 1.4, epsEstimated: 1.45 },
    ])).toEqual({ date: "2026-10-30", actual: 1.65, estimate: 1.5, surprisePct: 10 });
    expect(fmpSurprise([])).toBeNull();
  });
});
