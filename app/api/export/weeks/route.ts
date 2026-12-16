import { weeks } from "@/lib/metrics";
import { csvEscape } from "@/lib/fmt";

export const dynamic = "force-dynamic";

export async function GET() {
  const w = await weeks();
  const cols = ["label", "bookId", "start", "end", "daysElapsed", "inProgress", "startEquity", "endEquity", "pnl", "pnlPct", "pnlInr", "spyRet", "excess", "anandRet", "opened", "completed", "winRate", "avgWin", "avgLoss", "maxDd", "breaches", "costUsd", "costPerTrade", "smallSample"] as const;
  const lines = [cols.join(","), ...w.map((r) => cols.map((c) => csvEscape((r as Record<string, unknown>)[c])).join(","))];
  return new Response(lines.join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="anchorline-weeks.csv"' } });
}
