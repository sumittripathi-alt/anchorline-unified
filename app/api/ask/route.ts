import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { answerQuestion } from "@/lib/ai/ask";
import { flags } from "@/lib/store";
import { db, schema } from "@/lib/db/client";
import { and, eq, gte, sql } from "drizzle-orm";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const fl = await flags();
  if (!fl.ask_enabled) return NextResponse.json({ answer: "Ask Anchorline is switched off." });
  const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const ipHash = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  const minute = await db().select({ c: sql<number>`count(*)` }).from(schema.chatLogs).where(and(eq(schema.chatLogs.ipHash, ipHash), gte(schema.chatLogs.at, new Date(Date.now() - 60000))));
  const day = await db().select({ c: sql<number>`count(*)` }).from(schema.chatLogs).where(and(eq(schema.chatLogs.ipHash, ipHash), gte(schema.chatLogs.at, new Date(Date.now() - 86400000))));
  if (Number(minute[0]?.c) >= 10 || Number(day[0]?.c) >= 200) return NextResponse.json({ answer: "Too many questions — please wait a minute." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  const q = String(body.question || "").trim();
  if (!q) return NextResponse.json({ answer: "Ask me about trades, sources, conditions or results." });
  const r = await answerQuestion(q, "dashboard", ipHash);
  return NextResponse.json(r);
}
