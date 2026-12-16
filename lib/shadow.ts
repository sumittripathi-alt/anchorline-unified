// "Anand mode": each day's top-scored idea, as if 100% of the portfolio went into it. Never executed.
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "./db/client";
import { etDate, etMinutes, etToUtc } from "./time";

export async function updateAnandPick() {
  const today = etDate();
  if (etMinutes() > 15 * 60) return null; // pick freezes at 3 pm ET
  const since = etToUtc(today, "00:00");
  const top = await db().select().from(schema.signals).where(and(gte(schema.signals.at, since), isNotNull(schema.signals.score), inArray(schema.signals.decision, ["candidate", "traded", "near_miss"])))
    .orderBy(desc(schema.signals.score)).limit(1);
  const best = top[0];
  if (!best) return null;
  const price = (best.context as { price?: number })?.price;
  if (!price) return null;
  const ex = (await db().select().from(schema.shadows).where(and(eq(schema.shadows.kind, "anand"), eq(schema.shadows.date, today))))[0];
  if (!ex) {
    await db().insert(schema.shadows).values({ signalId: best.id, ticker: best.ticker, kind: "anand", date: today, entryAt: best.at, entryPrice: price, score: best.score });
  } else if (ex.signalId !== best.id && (best.score ?? 0) > (ex.score ?? 0) && ex.status === "open") {
    await db().update(schema.shadows).set({ signalId: best.id, ticker: best.ticker, entryAt: best.at, entryPrice: price, score: best.score }).where(eq(schema.shadows.id, ex.id));
  }
  return best.ticker;
}
