import { NextResponse } from "next/server";
import { buildReport } from "@/lib/report";
import { getBooks } from "@/lib/store";
import { env } from "@/lib/env";
import { etDate } from "@/lib/time";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
// Preview a report (HTML) — protected by CRON_SECRET.
export async function GET(req: Request) {
  const u = new URL(req.url);
  if (u.searchParams.get("key") !== env("CRON_SECRET") || !env("CRON_SECRET")) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const b = (await getBooks()).find((x) => x.id === (u.searchParams.get("book") || "X"))!;
  const r = await buildReport(b, u.searchParams.get("date") || etDate(), u.searchParams.get("kind") === "wrap" ? "wrap" : "report");
  return new NextResponse(`<h4>${r.subject}</h4>${r.html}`, { headers: { "content-type": "text/html; charset=utf-8" } });
}
