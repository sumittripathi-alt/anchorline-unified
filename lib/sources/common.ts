import { createHash } from "crypto";
import { XMLParser } from "fast-xml-parser";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { ambiguousTickerOk } from "../rules/tickers";

export type NewsItemIn = {
  channel: string; publisher: string | null; author: string | null; url: string;
  publishedAt: Date; tickers: string[]; headline: string; bodyText: string | null; raw: unknown;
};

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function normTitle(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/** Store first, process second (R3). Returns number of NEW items. */
export async function storeItems(items: NewsItemIn[]): Promise<number> {
  let added = 0;
  for (const it of items) {
    if (!it.url || !it.headline) continue;
    const id = sha(`${it.channel}|${it.url}`).slice(0, 32);
    const body = (it.bodyText || "").slice(0, 20000);
    const contentHash = sha(normTitle(it.headline) + "|" + normTitle(body.slice(0, 600))).slice(0, 24);
    const all = [...new Set(it.tickers.map((t) => t.toUpperCase().trim()).filter((t) => /^[A-Z][A-Z.]{0,5}$/.test(t)))];
    // R-U8: for channels that read tickers out of the text, an ambiguous symbol must be written as a ticker
    const nameTagged = new Set(((it.raw as { nameMatched?: string[] } | null)?.nameMatched) ?? []);
    const tickers = all.filter((t) => nameTagged.has(t) || ambiguousTickerOk(t, { channel: it.channel, text: `${it.headline} ${it.bodyText ?? ""}` }));
    const droppedAmbiguous = all.length > 0 && tickers.length === 0;
    const r = await db().insert(schema.newsItems).values({
      id, channel: it.channel, publisher: it.publisher, author: it.author, url: it.url,
      publishedAt: it.publishedAt, tickers, headline: it.headline.slice(0, 500), bodyText: body,
      contentHash, raw: it.raw as object, status: tickers.length ? "new" : "skipped",
      skipReason: tickers.length ? null : droppedAmbiguous ? "ambiguous_ticker" : "no_ticker",
    }).onConflictDoNothing().returning({ id: schema.newsItems.id });
    if (r.length) added++;
  }
  return added;
}

export async function markSource(channel: string, ok: boolean, count: number, error?: string) {
  const now = new Date();
  await db().insert(schema.sourceHealth).values({
    channel, lastOkAt: ok ? now : null, lastErrorAt: ok ? null : now, lastError: ok ? null : (error || "").slice(0, 500),
    itemsTotal: count, lastCount: count,
  }).onConflictDoUpdate({
    target: schema.sourceHealth.channel,
    set: ok
      ? { lastOkAt: now, lastCount: count, itemsTotal: sql`${schema.sourceHealth.itemsTotal} + ${count}` }
      : { lastErrorAt: now, lastError: (error || "").slice(0, 500) },
  });
}

export const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", removeNSPrefix: false });

export function asArray<T>(x: T | T[] | undefined | null): T[] {
  if (!x) return [];
  return Array.isArray(x) ? x : [x];
}
export function txt(x: unknown): string {
  if (x === null || x === undefined) return "";
  if (typeof x === "string") return x;
  if (typeof x === "number") return String(x);
  if (typeof x === "object" && "#text" in (x as Record<string, unknown>)) return String((x as Record<string, unknown>)["#text"]);
  return "";
}

export async function fetchText(url: string, headers: Record<string, string> = {}, timeoutMs = 10000) {
  const res = await fetch(url, {
    headers: { "User-Agent": "AnchorlinePilot/1.0 (+news reader)", Accept: "*/*", ...headers },
    cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

/** Wire ticker regex: "(NASDAQ: XXXX)", "(NYSE: XXX)", "NYSE American: XX", "Nasdaq: XXXX". */
export function wireTickers(text: string): string[] {
  const out = new Set<string>();
  const re = /\b(?:NASDAQ|Nasdaq|NYSE American|NYSE Arca|NYSE|Cboe|CBOE|NYSEAMERICAN)(?:\s*(?:GS|GM|CM|Global Select Market|Global Market|Capital Market))?\s*[:：]\s*"?([A-Z]{1,5}(?:\.[A-Z])?)\b/g;
  let m;
  while ((m = re.exec(text))) out.add(m[1]);
  return [...out];
}

export async function getSourceHealth() {
  return db().select().from(schema.sourceHealth);
}
export async function sourceOk(channel: string) {
  const r = await db().select().from(schema.sourceHealth).where(eq(schema.sourceHealth.channel, channel)).limit(1);
  return r[0] ?? null;
}
