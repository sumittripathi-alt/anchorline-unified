import { NextResponse } from "next/server";
import { buildComponentMap } from "@/lib/component-map";

export const dynamic = "force-dynamic";

/** Machine-readable Component Map: integrations, sources, scoring, gates, live config, trust and quality evidence. */
export async function GET() {
  try {
    return NextResponse.json(await buildComponentMap(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
