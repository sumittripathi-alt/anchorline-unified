import { NextResponse } from "next/server";
import { healthSnapshot } from "@/lib/health";
export const dynamic = "force-dynamic";
export async function GET() {
  const h = await healthSnapshot();
  return NextResponse.json(h, { status: h.ok ? 200 : 503 });
}
