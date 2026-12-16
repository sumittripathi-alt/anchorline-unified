import { after, NextResponse } from "next/server";
import { runTick } from "@/lib/tick";
import { env } from "@/lib/env";

// The scheduler only needs to know the tick was accepted: we reply 202 at once and finish the work with after(),
// inside the same 60 s function budget, so a short timeout on cron-job.org can never cut a tick short.
// ?wait=1 runs synchronously and returns the full result (manual testing). ?book=X limits the tick to one book.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorised(req: Request) {
  const secret = env("CRON_SECRET");
  const h = req.headers.get("authorization") || "";
  const q = new URL(req.url).searchParams.get("key");
  return !!secret && (h === `Bearer ${secret}` || q === secret);
}

async function handle(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const src = (sp.get("src") || "manual").slice(0, 20);
  const book = sp.get("book");
  const opts = book && ["X", "P"].includes(book) ? { books: [book] } : {};
  if (sp.get("wait") === "1") return NextResponse.json(await runTick(src, opts));
  after(async () => { try { await runTick(src, opts); } catch (e) { console.error("tick failed", e); } });
  return NextResponse.json({ accepted: true, src, ...(book ? { book } : {}), at: new Date().toISOString() }, { status: 202 });
}
export const POST = handle;
export const GET = handle;
