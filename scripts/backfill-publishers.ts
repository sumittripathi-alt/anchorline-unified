// P1-1 one-off (idempotent): create the publisher/author/issuer rows for news already stored and set their
// items-seen counts and last item time from news_items. Trust is untouched (new rows sit at their prior).
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", quiet: true });
(async () => {
  const { db, schema } = await import("../lib/db/client");
  const { publisherOf } = await import("../lib/pipeline/signals");
  const { ensureSource } = await import("../lib/sources/registry");
  const { eq, ne } = await import("drizzle-orm");
  const items = await db().select({ channel: schema.newsItems.channel, author: schema.newsItems.author, publisher: schema.newsItems.publisher, raw: schema.newsItems.raw, tickers: schema.newsItems.tickers, publishedAt: schema.newsItems.publishedAt })
    .from(schema.newsItems).where(ne(schema.newsItems.status, "skipped"));
  const agg = new Map<string, { channel: string; pub: string; n: number; last: Date }>();
  for (const it of items) {
    const p = publisherOf(it); if (!p) continue;
    const k = `${it.channel}|${p}`; const a = agg.get(k) ?? { channel: it.channel, pub: p, n: 0, last: new Date(0) };
    a.n++; if (new Date(it.publishedAt) > a.last) a.last = new Date(it.publishedAt); agg.set(k, a);
  }
  for (const [k, a] of agg) {
    await ensureSource(a.channel, a.pub);
    await db().update(schema.sources).set({ itemsSeen: a.n, lastSeenAt: a.last }).where(eq(schema.sources.key, k));
  }
  const byCh: Record<string, number> = {}; for (const a of agg.values()) byCh[a.channel] = (byCh[a.channel] ?? 0) + 1;
  console.log(`publisher rows: ${agg.size}`, byCh);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
