import { NextResponse } from "next/server";
import { reasoningFor } from "@/lib/reasoning";

export const dynamic = "force-dynamic";

/** GET /api/reasoning?trade=P-T011 | ?signal=123 — everything the Trade Reasoning Drawer shows for one row. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const trade = u.searchParams.get("trade");
  const sig = u.searchParams.get("signal");
  const signalId = sig && /^\d+$/.test(sig) ? Number(sig) : null;
  if (!trade && !signalId) return NextResponse.json({ ok: false, error: "pass ?trade= or ?signal=" }, { status: 400 });
  if (trade && !/^[PX]-T\d{3,}$/i.test(trade)) return NextResponse.json({ ok: false, error: "bad trade id" }, { status: 400 });
  try {
    const r = await reasoningFor({ tradeId: trade, signalId });
    if (!r) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    return NextResponse.json({ ok: true, reasoning: r });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
