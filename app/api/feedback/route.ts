import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { recordAuditEvent } from "@/lib/audit/ledger";
import { isAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

const FeedbackInput = z.object({
  tradeId: z.string().max(40).optional().nullable(),
  signalId: z.number().int().optional().nullable(),
  ticker: z.string().max(16).optional().nullable(),
  author: z.string().min(1).max(80).default("Karthik (CIO)"),
  category: z.enum(["good_call", "flag_source", "review_risk", "note"]).default("note"),
  comment: z.string().min(3).max(1000),
});

export async function GET() {
  try {
    const items = await db()
      .select()
      .from(schema.aiFeedback)
      .orderBy(desc(schema.aiFeedback.at))
      .limit(100);
    return NextResponse.json({ ok: true, items });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  // Writes go into the hash-chained audit ledger, so only a signed-in admin (CIO) may post.
  if (!(await isAdmin())) {
    return NextResponse.json({ ok: false, error: "Sign in at /admin to leave feedback." }, { status: 401 });
  }
  try {
    const body = await req.json();
    const parsed = FeedbackInput.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Invalid feedback payload" },
        { status: 400 }
      );
    }
    const data = parsed.data;
    const [inserted] = await db()
      .insert(schema.aiFeedback)
      .values({
        tradeId: data.tradeId ?? null,
        signalId: data.signalId ?? null,
        ticker: data.ticker ? data.ticker.toUpperCase() : null,
        author: data.author,
        category: data.category,
        comment: data.comment,
      })
      .returning();

    await recordAuditEvent({
      actor: data.author,
      eventType: "AI_FEEDBACK_RECORDED",
      entityType: data.tradeId ? "TRADE" : data.signalId ? "SIGNAL" : "GENERAL",
      entityId: data.tradeId ?? String(data.signalId ?? inserted.id),
      summary: `${data.category}: ${data.comment.slice(0, 140)}`,
      payload: { feedbackId: inserted.id, ticker: data.ticker, category: data.category },
    }).catch(() => {});

    return NextResponse.json({ ok: true, item: inserted }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
