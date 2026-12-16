import { tradesFor } from "@/lib/metrics";
import { csvEscape } from "@/lib/fmt";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const book = u.searchParams.get("book") || undefined;
  const rows = await tradesFor(book);
  const cols = ["id", "bookId", "ticker", "company", "sector", "status", "score", "band", "sizePct", "qty", "entryTime", "entryPrice", "stopPrice", "targetPrice", "sellBy", "exitTime", "exitPrice", "exitRule", "pnlUsd", "pnlPct", "spyReturn", "sectorReturn", "excess", "verdict", "configVersion", "sourceKey", "trustAtEntry", "newsHeadline", "newsUrl", "entryClientId", "reasonText", "lessonText"] as const;
  const lines = [cols.join(",")];
  for (const r of rows) lines.push(cols.map((c) => { const v = (r as Record<string, unknown>)[c]; return csvEscape(v instanceof Date ? v.toISOString() : v); }).join(","));
  return new Response(lines.join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="anchorline-trades${book ? "-" + book : ""}.csv"` } });
}
