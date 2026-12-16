import { NextResponse } from "next/server";
import { trustPayload } from "@/lib/trust";

export const dynamic = "force-dynamic";

/** 3-Level Trust Layer API — Level 1 formulas, Level 2 SHA-256 audit trail, Level 3 AI confidence & Bull/Bear debates. */
export async function GET(req: Request) {
  try {
    const book = new URL(req.url).searchParams.get("book");
    return NextResponse.json(await trustPayload(book === "P" || book === "X" ? book : null));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
