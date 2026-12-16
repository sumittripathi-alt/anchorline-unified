import { NextResponse } from "next/server";
import { and, desc, gte, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getCalendar } from "@/lib/alpaca/data";
import { bookState } from "@/lib/pipeline/books";
import { currentConfig, flags, getBooks } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Decision funnel: how every signal of the last 24 h ended, the best-scoring ones with each book's verdict, and each book's phase now. Public, read-only. */
export async function GET() {
  try {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [cfgRow, fl, books, cal] = await Promise.all([currentConfig(), flags(), getBooks(), getCalendar().catch(() => [])]);
    const byDecision = await db().select({ decision: schema.signals.decision, rule: schema.signals.rejectRule, n: sql<number>`count(*)::int` })
      .from(schema.signals).where(gte(schema.signals.at, since)).groupBy(schema.signals.decision, schema.signals.rejectRule).orderBy(desc(sql`count(*)`));
    const top = await db().select({ id: schema.signals.id, at: schema.signals.at, ticker: schema.signals.ticker, score: schema.signals.score, band: schema.signals.band,
      decision: schema.signals.decision, rule: schema.signals.rejectRule, detail: schema.signals.rejectDetail, bookResults: schema.signals.bookResults })
      .from(schema.signals).where(and(gte(schema.signals.at, since), sql`${schema.signals.score} IS NOT NULL`)).orderBy(desc(schema.signals.score)).limit(15);
    return NextResponse.json({
      now: new Date().toISOString(), entriesEnabled: !!fl.entries_enabled, thresholds: { half: cfgRow.params.entry_threshold_half, full: cfgRow.params.entry_threshold_full },
      books: books.map((b) => ({ id: b.id, start: b.startDate, storedEnd: b.endDate, ...bookState(b, cfgRow.params, cal) })),
      byDecision, top,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
