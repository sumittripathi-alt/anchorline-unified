import { NextResponse } from "next/server";
import { recentAuditEvents, verifyAuditChain } from "@/lib/audit/ledger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [verification, recent] = await Promise.all([
      verifyAuditChain(),
      recentAuditEvents(25),
    ]);
    return NextResponse.json({
      ok: true,
      ...verification,
      recent,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error).message },
      { status: 500 }
    );
  }
}
