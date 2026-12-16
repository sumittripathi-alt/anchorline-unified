// Channel ingesters. Each returns the number of new items stored; failures are recorded in source_health.
import { secUserAgent, env } from "../env";
import { data } from "../alpaca/client";
import { kvGet, kvSet } from "../store";
import { asArray, fetchText, markSource, storeItems, stripHtml, txt, wireTickers, xml, type NewsItemIn } from "./common";
import { db, schema } from "../db/client";
import { etToUtc } from "../time";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function guarded(channel: string, fn: () => Promise<number>): Promise<{ channel: string; added: number; error?: string }> {
  try {
    const added = await fn();
    await markSource(channel, true, added);
    return { channel, added };
  } catch (e) {
    const msg = (e as Error).message;
    await markSource(channel, false, 0, msg);
    return { channel, added: 0, error: msg };
  }
}

// ---------------- Alpaca News (Benzinga) ----------------
type AlpacaNews = { id: number; headline: string; author: string; created_at: string; updated_at: string; summary: string; content: string; url: string; symbols: string[]; source: string };

export function ingestAlpacaNews() {
  return guarded("benzinga", async () => {
    const cur = await kvGet<string>("cursor:benzinga");
    let start = cur?.value || new Date(Date.now() - 6 * 3600_000).toISOString();
    let added = 0;
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ start, limit: "50", sort: "asc", include_content: "true" });
      const r = await data<{ news: AlpacaNews[]; next_page_token?: string }>(`/v1beta1/news?${q}`);
      const items: NewsItemIn[] = (r.news || []).filter((n) => n.url).map((n) => ({
        channel: "benzinga", publisher: "Benzinga", author: n.author || null, url: n.url,
        publishedAt: new Date(n.created_at), tickers: n.symbols || [], headline: stripHtml(n.headline || ""),
        bodyText: stripHtml([n.summary, n.content].filter(Boolean).join("\n")), raw: { id: n.id, source: n.source, symbols: n.symbols },
      }));
      added += await storeItems(items);
      if (!r.news?.length) break;
      const last = r.news[r.news.length - 1].created_at;
      start = new Date(new Date(last).getTime() + 1000).toISOString();
      await kvSet("cursor:benzinga", start);
      if (r.news.length < 50) break;
    }
    return added;
  });
}

// ---------------- SEC EDGAR 8-K ----------------
export async function cikMap(): Promise<Record<string, { ticker: string; title: string }>> {
  const c = await kvGet<Record<string, { ticker: string; title: string }>>("sec:cikmap");
  if (c && Date.now() - new Date(c.updatedAt).getTime() < 24 * 3600_000) return c.value;
  const raw = JSON.parse(await fetchText("https://www.sec.gov/files/company_tickers.json", { "User-Agent": secUserAgent() }, 20000)) as Record<string, { cik_str: number; ticker: string; title: string }>;
  const m: Record<string, { ticker: string; title: string }> = {};
  for (const v of Object.values(raw)) if (!m[String(v.cik_str)]) m[String(v.cik_str)] = { ticker: v.ticker, title: v.title };
  await kvSet("sec:cikmap", m);
  return m;
}

export async function companyNames(): Promise<{ ticker: string; title: string }[]> {
  const m = await cikMap();
  return Object.values(m);
}

export function ingestEdgar8k(maxNew = 12, budgetMs = 14000) {
  return guarded("sec_8k", async () => {
    const deadline = Date.now() + budgetMs; // stay well inside the 60 s function limit; the rest waits for the next tick
    const ua = { "User-Agent": secUserAgent(), "Accept-Encoding": "gzip, deflate" };
    const feed = xml.parse(await fetchText("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=100&output=atom", ua, 15000));
    const entries = asArray(feed?.feed?.entry);
    const map = await cikMap();
    const parsed = entries.map((e: Record<string, unknown>) => {
      const title = txt(e.title);
      const link = (e.link as Record<string, string>)?.["@_href"] || "";
      const m = title.match(/^8-K(?:\/A)?\s+-\s+(.+?)\s+\((\d{10})\)/);
      const cik = m ? String(Number(m[2])) : "";
      const summary = stripHtml(txt(e.summary));
      const items = [...summary.matchAll(/Item\s+(\d\.\d{2})/g)].map((x) => x[1]);
      return { title, company: m?.[1] ?? "", cik, link, updated: txt(e.updated), items, summary, amend: /8-K\/A/.test(title) };
    }).filter((x) => x.link && x.cik && map[x.cik] && !x.amend);
    const seen = (await kvGet<string[]>("sec:seen"))?.value || [];
    const seenSet = new Set(seen);
    const fresh = parsed.filter((p) => !seenSet.has(p.link)).slice(0, maxNew);
    let added = 0;
    for (const f of fresh) {
      if (Date.now() > deadline) break;
      try {
        await sleep(150);
        const idx = await fetchText(f.link, ua, 10000);
        // document table rows: href + type
        const rows = [...idx.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => r[0]);
        const docs: { href: string; type: string }[] = [];
        for (const r of rows) {
          const href = r.match(/href="([^"]+\.htm[l]?)"/i)?.[1];
          const cells = [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripHtml(c[1]));
          if (href && cells.length >= 4) docs.push({ href: href.replace(/^\/ix\?doc=/, ""), type: cells[3] });
        }
        const primary = docs.find((d) => /^8-K/i.test(d.type));
        const ex99 = docs.find((d) => /^EX-99/i.test(d.type));
        const abs = (h: string) => (h.startsWith("http") ? h : `https://www.sec.gov${h}`);
        await sleep(150);
        const [pTxt, xTxt] = await Promise.all([
          primary ? fetchText(abs(primary.href), ua, 8000).then((t) => stripHtml(t).slice(0, 9000)).catch(() => "") : Promise.resolve(""),
          ex99 ? fetchText(abs(ex99.href), ua, 8000).then((t) => stripHtml(t).slice(0, 11000)).catch(() => "") : Promise.resolve(""),
        ]);
        const body = [pTxt, xTxt].filter(Boolean).join("\n");
        const tk = map[f.cik].ticker;
        const itemsTxt = f.items.length ? `Items ${f.items.join(", ")}` : "8-K";
        added += await storeItems([{
          channel: "sec_8k", publisher: "SEC EDGAR", author: f.company,
          url: primary ? abs(primary.href) : f.link,
          publishedAt: new Date(f.updated), tickers: [tk],
          headline: `${f.company} files 8-K (${itemsTxt})`,
          bodyText: body || f.summary,
          raw: { index: f.link, items: f.items, ex99: ex99 ? abs(ex99.href) : null, cik: f.cik, company: f.company },
        }]);
      } catch { /* try next tick */ continue; }
      seenSet.add(f.link);
    }
    await kvSet("sec:seen", [...seenSet].slice(-600));
    return added;
  });
}

// ---------------- SEC EDGAR Form 4 (insider transactions) ----------------
// The getcurrent Atom feed lists each Form 4 twice (once under the issuer, once under the reporting owner); we keep the
// "(Issuer)" rows, open the filing index, read the raw ownership XML, and store ONLY open-market purchases (code "P").
// Sales, grants and option exercises are noise for a long-only 1–3 day book. Purchases feed corroboration (R-S1)
// and the optional insider score part (flag `insider_feed_enabled`).
export type Form4Txn = { code: string; acquired: boolean; shares: number; price: number | null; date: string | null };
export type Form4Parsed = { ticker: string | null; issuer: string; owner: string; role: string; txns: Form4Txn[] };

/** Safe nested lookup into parsed XML. */
function at(o: unknown, ...path: string[]): unknown {
  let cur: unknown = o;
  for (const k of path) { if (cur === null || typeof cur !== "object") return undefined; cur = (cur as Record<string, unknown>)[k]; }
  return cur;
}

export function parseForm4Xml(body: string): Form4Parsed | null {
  const doc = at(xml.parse(body), "ownershipDocument");
  if (!doc) return null;
  const v = (x: unknown) => txt(at(x, "value") ?? x).trim();
  const o = (asArray(at(doc, "reportingOwner")) as unknown[])[0] ?? {};
  const rel = at(o, "reportingOwnerRelationship") ?? {};
  const isTrue = (x: unknown) => ["1", "true"].includes(txt(x).trim().toLowerCase());
  const role = [txt(at(rel, "officerTitle")).trim(), isTrue(at(rel, "isDirector")) ? "Director" : "", isTrue(at(rel, "isTenPercentOwner")) ? "10% owner" : ""].filter(Boolean).join(", ") || (isTrue(at(rel, "isOfficer")) ? "Officer" : "Insider");
  const txns = (asArray(at(doc, "nonDerivativeTable", "nonDerivativeTransaction")) as unknown[]).map((t) => {
    const price = Number(v(at(t, "transactionAmounts", "transactionPricePerShare")));
    return {
      code: txt(at(t, "transactionCoding", "transactionCode")).trim(),
      acquired: v(at(t, "transactionAmounts", "transactionAcquiredDisposedCode")) === "A",
      shares: Number(v(at(t, "transactionAmounts", "transactionShares"))) || 0,
      price: Number.isFinite(price) && price > 0 ? price : null,
      date: v(at(t, "transactionDate")) || null,
    };
  });
  return {
    ticker: txt(at(doc, "issuer", "issuerTradingSymbol")).trim().toUpperCase() || null,
    issuer: txt(at(doc, "issuer", "issuerName")).trim(),
    owner: txt(at(o, "reportingOwnerId", "rptOwnerName")).trim(),
    role, txns,
  };
}

/** Summarise open-market purchases (code P, acquired). null when the filing has none. */
export function form4Purchase(p: Form4Parsed) {
  const buys = p.txns.filter((t) => t.code === "P" && t.acquired && t.shares > 0);
  if (!buys.length || !p.ticker) return null;
  const shares = buys.reduce((s, t) => s + t.shares, 0);
  const priced = buys.filter((t) => t.price);
  const value = priced.reduce((s, t) => s + t.shares * (t.price as number), 0);
  const avg = priced.length ? value / priced.reduce((s, t) => s + t.shares, 0) : null;
  const fmtShares = shares.toLocaleString("en-US");
  const headline = `${p.owner} (${p.role}) buys ${fmtShares} shares of ${p.issuer}${avg ? ` at avg $${avg.toFixed(2)}` : ""} — SEC Form 4`;
  const body = `Open-market purchase reported on SEC Form 4. ${p.owner}, ${p.role} of ${p.issuer} (${p.ticker}), bought ${fmtShares} shares` +
    `${avg ? ` at an average price of $${avg.toFixed(2)} (about $${Math.round(value).toLocaleString("en-US")} in total)` : ""}` +
    `${buys[0].date ? ` on ${buys[0].date}` : ""}.`;
  return { ticker: p.ticker, shares, value: priced.length ? value : null, avgPrice: avg, headline, body };
}

export function ingestEdgarForm4(maxNew = 15, budgetMs = 12000) {
  return guarded("sec_form4", async () => {
    const deadline = Date.now() + budgetMs;
    const ua = { "User-Agent": secUserAgent(), "Accept-Encoding": "gzip, deflate" };
    const feed = xml.parse(await fetchText("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=4&owner=include&count=100&output=atom", ua, 15000));
    const entries = asArray(feed?.feed?.entry) as Record<string, unknown>[];
    const rows = entries.map((e) => ({ title: txt(e.title), link: (e.link as Record<string, string>)?.["@_href"] || "", updated: txt(e.updated) }))
      .filter((x) => x.link && /^4(\/A)?\s+-\s+.+\(Issuer\)\s*$/.test(x.title) && !/^4\/A/.test(x.title));
    const seenSet = new Set((await kvGet<string[]>("sec4:seen"))?.value || []);
    const fresh = rows.filter((r) => !seenSet.has(r.link)).slice(0, maxNew);
    let added = 0;
    for (const f of fresh) {
      if (Date.now() > deadline) break;
      try {
        await sleep(120);
        const idx = await fetchText(f.link, ua, 8000);
        const href = [...idx.matchAll(/href="([^"]+\.xml)"/gi)].map((m) => m[1]).find((h) => !/xsl/i.test(h));
        if (!href) { seenSet.add(f.link); continue; }
        const abs = href.startsWith("http") ? href : `https://www.sec.gov${href}`;
        await sleep(120);
        const parsed = parseForm4Xml(await fetchText(abs, ua, 8000));
        const buy = parsed ? form4Purchase(parsed) : null;
        if (parsed && buy) {
          added += await storeItems([{
            channel: "sec_form4", publisher: "SEC EDGAR", author: parsed.owner, url: f.link,
            publishedAt: new Date(f.updated || Date.now()), tickers: [buy.ticker], headline: buy.headline, bodyText: buy.body,
            raw: { kind: "form4_purchase", xml: abs, owner: parsed.owner, role: parsed.role, shares: buy.shares, value: buy.value, avgPrice: buy.avgPrice },
          }]);
        }
      } catch { continue; } // retried next tick
      seenSet.add(f.link);
    }
    await kvSet("sec4:seen", [...seenSet].slice(-800));
    return added;
  });
}

// ---------------- CNBC Earnings RSS ----------------
// CNBC headlines rarely carry exchange tickers, so we fall back to matching SEC company names (same approach as FDA).
export const CNBC_EARNINGS_URL = "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135";

export function nameMatcher(names: { ticker: string; title: string }[]) {
  const norm = (s: string) => " " + s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ") + " ";
  const cleaned = names.map((n) => ({
    ticker: n.ticker,
    key: norm(n.title.replace(/\b(inc|corp|corporation|co|ltd|plc|holdings|group|n\.?v|s\.?a|ag|limited|company|the)\b\.?/gi, "")).trim(),
  })).filter((n) => n.key.length >= 6);
  return (text: string, max = 2) => {
    const hay = norm(text); const out: string[] = [];
    for (const n of cleaned) if (hay.includes(` ${n.key} `)) { out.push(n.ticker); if (out.length >= max) break; }
    return out;
  };
}

export function parseCnbcRss(body: string) {
  const feed = xml.parse(body);
  const items = asArray(feed?.rss?.channel?.item) as Record<string, unknown>[];
  return items.map((it) => ({
    title: stripHtml(txt(it.title)), desc: stripHtml(txt(it.description)),
    link: (txt(it.link) || txt(it.guid)).replace(/^http:/, "https:"), at: txt(it.pubDate),
  })).filter((x) => x.title && x.link);
}

export function ingestCnbcEarnings() {
  return guarded("cnbc_earnings", async () => {
    const rows = parseCnbcRss(await fetchText(CNBC_EARNINGS_URL, { "User-Agent": secUserAgent() }, 12000));
    const match = nameMatcher(await companyNames());
    const out: NewsItemIn[] = [];
    for (const r of rows) {
      let tickers = wireTickers(`${r.title} ${r.desc}`);
      const nameMatched: string[] = [];
      if (!tickers.length) { tickers = match(`${r.title} ${r.desc}`); nameMatched.push(...tickers); }
      out.push({ channel: "cnbc_earnings", publisher: "CNBC", author: null, url: r.link, publishedAt: new Date(r.at || Date.now()), tickers, headline: r.title, bodyText: r.desc, raw: { feed: CNBC_EARNINGS_URL, nameMatched } });
    }
    return storeItems(out);
  });
}

// ---------------- Issuer press wires ----------------
const WIRES = [
  { channel: "businesswire", url: "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeEFtRWA==", publisher: "Business Wire" },
  { channel: "prnewswire", url: "https://www.prnewswire.com/rss/news-releases-list.rss", publisher: "PR Newswire" },
];

export function ingestWires() {
  return Promise.all(WIRES.map((w) => guarded(w.channel, async () => {
    const feed = xml.parse(await fetchText(w.url, { "User-Agent": secUserAgent() }, 12000));
    const items = asArray(feed?.rss?.channel?.item) as Record<string, unknown>[];
    const out: NewsItemIn[] = [];
    for (const it of items) {
      const title = stripHtml(txt(it.title));
      const desc = stripHtml(txt(it.description));
      const link = txt(it.link) || txt(it.guid);
      const tickers = wireTickers(`${title} ${desc}`);
      out.push({
        channel: w.channel, publisher: w.publisher, author: null, url: link,
        publishedAt: new Date(txt(it.pubDate) || Date.now()), tickers, headline: title, bodyText: desc, raw: { feed: w.url },
      });
    }
    return storeItems(out);
  })));
}

// ---------------- FDA ----------------
export function ingestFda() {
  return guarded("fda", async () => {
    const feed = xml.parse(await fetchText("https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml", { "User-Agent": secUserAgent() }, 12000));
    const items = asArray(feed?.rss?.channel?.item) as Record<string, unknown>[];
    const names = await companyNames();
    const norm = (s: string) => " " + s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ") + " ";
    const cleaned = names.map((n) => ({
      ticker: n.ticker,
      key: norm(n.title.replace(/\b(inc|corp|corporation|co|ltd|plc|holdings|group|n\.?v|s\.?a|ag|limited|company|the)\b\.?/gi, "")).trim(),
    })).filter((n) => n.key.length >= 6);
    const out: NewsItemIn[] = [];
    for (const it of items) {
      const title = stripHtml(txt(it.title)); const desc = stripHtml(txt(it.description));
      const hay = norm(`${title} ${desc}`);
      const tks = wireTickers(`${title} ${desc}`); const nameMatched: string[] = [];
      if (!tks.length) for (const n of cleaned) if (hay.includes(` ${n.key} `)) { tks.push(n.ticker); nameMatched.push(n.ticker); if (tks.length >= 2) break; }
      out.push({ channel: "fda", publisher: "FDA", author: null, url: txt(it.link).replace(/^http:/, "https:"), publishedAt: new Date(txt(it.pubDate) || Date.now()), tickers: tks, headline: title, bodyText: desc, raw: { nameMatched } });
    }
    return storeItems(out);
  });
}

// ---------------- Federal Reserve (context only) ----------------
export function ingestFed() {
  return guarded("fed", async () => {
    const feed = xml.parse(await fetchText("https://www.federalreserve.gov/feeds/press_all.xml", { "User-Agent": secUserAgent() }, 12000));
    const items = asArray(feed?.rss?.channel?.item) as Record<string, unknown>[];
    const top = items.slice(0, 10).map((it) => ({ title: stripHtml(txt(it.title)), link: txt(it.link), at: txt(it.pubDate) }));
    await kvSet("fed:latest", top);
    return top.length;
  });
}

// ---------------- Nasdaq halts (context; often bot-protected → proxy check in R-13) ----------------
export function ingestHalts() {
  return guarded("nasdaq_halts", async () => {
    const body = await fetchText("https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts", { "User-Agent": secUserAgent() }, 8000);
    if (!body.includes("<rss")) throw new Error("halt feed unavailable (bot protection page) — using stale-quote proxy for R-13");
    const feed = xml.parse(body);
    const items = asArray(feed?.rss?.channel?.item) as Record<string, unknown>[];
    let n = 0;
    for (const it of items) {
      const sym = txt(it["ndaq:IssueSymbol"]); if (!sym) continue;
      const hd = txt(it["ndaq:HaltDate"]); const ht = txt(it["ndaq:HaltTime"]);
      const rd = txt(it["ndaq:ResumptionDate"]); const rt = txt(it["ndaq:ResumptionTradeTime"]);
      const toUtc = (d: string, t: string) => {
        const [mm, dd, yy] = d.split("/"); if (!yy) return null;
        return etToUtc(`${yy}-${mm}-${dd}`, t.slice(0, 5));
      };
      const haltedAt = toUtc(hd, ht); if (!haltedAt) continue;
      await db().insert(schema.halts).values({ symbol: sym, code: txt(it["ndaq:ReasonCode"]), haltedAt, resumedAt: rd && rt ? toUtc(rd, rt) : null, raw: it as object })
        .onConflictDoUpdate({ target: [schema.halts.symbol, schema.halts.haltedAt], set: { resumedAt: rd && rt ? toUtc(rd, rt) : null } });
      n++;
    }
    return n;
  });
}

export const FEEDS_ENABLED = () => env("DISABLE_FEEDS") !== "1";
