import { NextResponse } from "next/server";
import { z } from "zod";
import { generateStakeholderReport } from "@/lib/reports/generator";

export const dynamic = "force-dynamic";

const ReportReqSchema = z.object({
  audience: z.enum(["karthik_committee", "anand_executive", "family_statement"]).default("karthik_committee"),
  depth: z.enum(["core", "extended", "full_audit"]).default("extended"),
  bookId: z.string().optional(),
  familyId: z.string().optional(),
  format: z.enum(["json", "html"]).default("json"),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ReportReqSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Invalid report request" },
        { status: 400 }
      );
    }
    const { payload, html } = await generateStakeholderReport(parsed.data);
    if (parsed.data.format === "html") {
      return new NextResponse(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": `inline; filename="anchorline-${parsed.data.audience}.html"`,
        },
      });
    }
    return NextResponse.json({ ok: true, report: payload, html });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
