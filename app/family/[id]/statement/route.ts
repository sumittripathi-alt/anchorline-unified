import { createElement as h } from "react";
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { familyData, tokenOk } from "@/lib/family";
import { defaultBookId } from "@/lib/metrics";
import { istDate } from "@/lib/time";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const st = StyleSheet.create({
  page: { padding: 36, fontSize: 10, fontFamily: "Helvetica", color: "#111" },
  h1: { fontSize: 20, marginBottom: 4, fontFamily: "Helvetica-Bold" },
  muted: { color: "#666" },
  box: { marginTop: 14, padding: 12, borderWidth: 1, borderColor: "#ddd", borderRadius: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 },
  th: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#ccc", paddingBottom: 3, marginTop: 14, fontFamily: "Helvetica-Bold" },
  tr: { flexDirection: "row", paddingVertical: 2, borderBottomWidth: 0.5, borderColor: "#eee" },
});
const m = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = new URL(req.url);
  const fid = id.toUpperCase();
  if (!tokenOk(fid, u.searchParams.get("k"))) return new Response("Not found", { status: 404 });
  const bq = u.searchParams.get("book");
  const book = bq === "X" || bq === "P" ? bq : await defaultBookId();
  const v = await familyData(fid, book);
  if (!v) return new Response("Not found", { status: 404 });
  const trades = v.summary.trades.filter((t) => t.status !== "entry_cancelled");
  const kv = (k: string, val: string) => h(View, { style: st.row }, h(Text, { style: st.muted }, k), h(Text, null, val));
  const col = (w: string, t: string, bold = false) => h(Text, { style: { width: w, fontFamily: bold ? "Helvetica-Bold" : "Helvetica" } }, t);
  const doc = h(Document, { title: `Anchorline statement ${fid}` },
    h(Page, { size: "A4", style: st.page },
      h(Text, { style: st.h1 }, "Anchorline Capital — Pilot statement"),
      h(Text, { style: st.muted }, `${v.fam.name} · ${book === "P" ? "Pilot" : "Practice"} book · generated ${istDate()} IST · PAPER ACCOUNT`),
      h(View, { style: st.box },
        kv("Units held (illustrative share)", `${v.units.toFixed(2)} (${v.fam.sharePct}%)`),
        kv("Value per unit (NAV) at start", `$${v.navStart.toFixed(4)}`),
        kv("Value per unit (NAV) now", `$${v.nav.toFixed(4)}`),
        kv("Value at start", m(v.startValue)),
        kv("Value now", `${m(v.value)}  (Rs ${Math.round(v.value * v.fx.rate).toLocaleString("en-IN")} at ${v.fx.rate.toFixed(2)})`),
        kv("Period P&L", `${v.change >= 0 ? "+" : "-"}${m(Math.abs(v.change))} (${v.changePct.toFixed(2)}%)`),
        kv("Share of AI running cost", `$${v.costShare.toFixed(4)}`),
      ),
      h(View, { style: st.th }, col("14%", "Trade"), col("10%", "Stock"), col("44%", "Why (news)"), col("16%", "Status"), col("16%", "Result")),
      ...trades.slice(0, 40).map((t) => h(View, { style: st.tr, key: t.id },
        col("14%", t.id), col("10%", t.ticker), col("44%", (t.newsHeadline ?? "").slice(0, 70)), col("16%", t.status), col("16%", t.pnlPct !== null ? `${t.pnlPct.toFixed(2)}%` : "open"))),
      trades.length === 0 ? h(Text, { style: { marginTop: 8, color: "#666" } }, "No trades yet in this period.") : null,
      h(Text, { style: { marginTop: 24, fontSize: 8.5, color: "#666" } },
        "Disclaimer: This statement describes a paper-trading pilot using simulated money in an Alpaca paper account. No real money is invested or at risk. Family shares are illustrative and will be replaced with Anchorline's real allocations. Past results do not predict future results. Not investment advice."),
    ),
  );
  const buf = await renderToBuffer(doc);
  return new Response(new Uint8Array(buf), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="anchorline-statement-${fid}.pdf"` } });
}
