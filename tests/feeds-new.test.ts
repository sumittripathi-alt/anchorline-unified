import { describe, it, expect } from "vitest";
import { parseForm4Xml, form4Purchase, parseCnbcRss, nameMatcher } from "../lib/sources/feeds";

const FORM4 = `<?xml version="1.0"?>
<ownershipDocument>
  <issuer><issuerCik>0000320193</issuerCik><issuerName>Acme Robotics Inc</issuerName><issuerTradingSymbol>acme</issuerTradingSymbol></issuer>
  <reportingOwner>
    <reportingOwnerId><rptOwnerName>Doe Jane</rptOwnerName></reportingOwnerId>
    <reportingOwnerRelationship><isDirector>1</isDirector><isOfficer>1</isOfficer><officerTitle>Chief Executive Officer</officerTitle></reportingOwnerRelationship>
  </reportingOwner>
  <nonDerivativeTable>
    <nonDerivativeTransaction>
      <transactionDate><value>2026-12-14</value></transactionDate>
      <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>1000</value></transactionShares><transactionPricePerShare><value>50</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <transactionDate><value>2026-12-14</value></transactionDate>
      <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>1000</value></transactionShares><transactionPricePerShare><value>52</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
    </nonDerivativeTransaction>
    <nonDerivativeTransaction>
      <transactionCoding><transactionCode>S</transactionCode></transactionCoding>
      <transactionAmounts><transactionShares><value>500</value></transactionShares><transactionPricePerShare><value>53</value></transactionPricePerShare><transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode></transactionAmounts>
    </nonDerivativeTransaction>
  </nonDerivativeTable>
</ownershipDocument>`;

describe("SEC Form 4 parsing", () => {
  it("reads issuer, owner, role and transactions", () => {
    const p = parseForm4Xml(FORM4)!;
    expect(p.ticker).toBe("ACME");
    expect(p.owner).toBe("Doe Jane");
    expect(p.role).toContain("Chief Executive Officer");
    expect(p.role).toContain("Director");
    expect(p.txns).toHaveLength(3);
  });
  it("summarises only open-market purchases", () => {
    const b = form4Purchase(parseForm4Xml(FORM4)!)!;
    expect(b.shares).toBe(2000);
    expect(b.avgPrice).toBeCloseTo(51, 5);
    expect(b.value).toBe(102000);
    expect(b.headline).toMatch(/buys 2,000 shares of Acme Robotics Inc at avg \$51\.00/);
  });
  it("ignores filings with only sales or grants", () => {
    const salesOnly = FORM4.replace(/<transactionCode>P<\/transactionCode>/g, "<transactionCode>A</transactionCode>");
    expect(form4Purchase(parseForm4Xml(salesOnly)!)).toBeNull();
  });
  it("returns null for non-Form-4 XML", () => {
    expect(parseForm4Xml("<rss><channel/></rss>")).toBeNull();
  });
});

describe("CNBC earnings RSS", () => {
  const RSS = `<?xml version="1.0"?><rss><channel>
    <item><title>Acme Robotics beats on earnings, raises full-year guidance</title><link>http://www.cnbc.com/2026/12/16/acme.html</link><description>Shares rose after hours.</description><pubDate>Wed, 16 Dec 2026 21:05:00 GMT</pubDate></item>
    <item><title></title><link>https://www.cnbc.com/x.html</link></item>
  </channel></rss>`;
  it("parses items, upgrades links to https and drops empty titles", () => {
    const rows = parseCnbcRss(RSS);
    expect(rows).toHaveLength(1);
    expect(rows[0].link).toBe("https://www.cnbc.com/2026/12/16/acme.html");
  });
  it("matches company names to tickers", () => {
    const m = nameMatcher([{ ticker: "ACME", title: "Acme Robotics Inc." }, { ticker: "ZZZ", title: "Zed Co" }]);
    expect(m("Acme Robotics beats on earnings")).toEqual(["ACME"]);
    expect(m("Nothing relevant here")).toEqual([]);
  });
});
