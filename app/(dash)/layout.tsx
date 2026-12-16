import type { ReactNode } from "react";
import Link from "next/link";
import { desc } from "drizzle-orm";
import { AlertTriangle, ShieldCheck, Download } from "lucide-react";
import { Sidebar, MobileNav, ThemeToggle, BookSwitcher, CommandPalette, LocalTime, type PaletteItem } from "@/components/chrome";
import { quickHealth } from "@/lib/health";
import { selectedBook } from "@/lib/view";
import { db, schema } from "@/lib/db/client";
import { familyToken, REP_FAMILY } from "@/lib/seed";
import { MODEL_ID } from "@/lib/ai/client";
import { senderAddress, env, singleBookMode } from "@/lib/env";
import { getBooks, kvGet, currentConfig } from "@/lib/store";
import { ruleBreaches, tradesFor } from "@/lib/metrics";
import { etDate, etMinutes, hhmmToMin } from "@/lib/time";
import { PageTitle } from "@/components/topbar";
import { ReasoningHost } from "@/components/TradeReasoningDrawer";
import type { CalDay } from "@/lib/calendar";

export const dynamic = "force-dynamic";

async function paletteItems(): Promise<PaletteItem[]> {
  try {
    const trades = await db().select({ id: schema.trades.id, ticker: schema.trades.ticker, headline: schema.trades.newsHeadline }).from(schema.trades).orderBy(desc(schema.trades.createdAt)).limit(200);
    const sources = await db().select({ key: schema.sources.key }).from(schema.sources).limit(200);
    const tickers = [...new Set(trades.map((t) => t.ticker))];
    return [
      ...trades.map((t) => ({ label: t.id, hint: `${t.ticker} · ${(t.headline ?? "").slice(0, 60)}`, href: `/trades/${t.id}`, group: "Trades" })),
      ...tickers.map((t) => ({ label: t, href: `/trades?q=${t}`, group: "Tickers" })),
      ...sources.map((s) => ({ label: s.key, href: `/sources#${encodeURIComponent(s.key)}`, group: "Sources" })),
      { label: "Week 0 · Practice", href: "/weeks#X-0", group: "Weeks" },
      { label: "Week 1 · Pilot", href: "/weeks#P-1", group: "Weeks" },
    ];
  } catch { return []; }
}

/** Market status from the cached Alpaca calendar (written by the tick) — never a broker call on page load. */
async function marketStatus(): Promise<{ open: boolean; label: string }> {
  try {
    const cal = (await kvGet<CalDay[]>("calendar"))?.value ?? [];
    const today = etDate();
    const day = cal.find((c) => c.date === today);
    if (!day) return { open: false, label: cal.length ? "Market Closed · Holiday/Weekend" : "Market Hours Unknown" };
    const m = etMinutes();
    if (m >= hhmmToMin(day.open) && m < hhmmToMin(day.close)) return { open: true, label: "Market Open · US Equities" };
    return { open: false, label: m < hhmmToMin(day.open) ? "Pre-Market · US Equities" : "Market Closed · US Equities" };
  } catch { return { open: false, label: "Market Hours Unknown" }; }
}

export default async function DashLayout({ children }: { children: ReactNode }) {
  const [health, book, items, books, market, breaches] = await Promise.all([
    quickHealth(),
    selectedBook(),
    paletteItems(),
    getBooks().catch(() => []),
    marketStatus(),
    (async () => { try { const b = await selectedBook(); const [t, c] = await Promise.all([tradesFor(b), currentConfig()]); return (await ruleBreaches(b, t, c.params)).length; } catch { return null; } })(),
  ]);
  const familyHref = `/family/${REP_FAMILY}?k=${familyToken(REP_FAMILY)}`;
  const p = books.find((b) => b.id === "P");
  const practiceBanner = book === "X";
  const pilotStarted = p ? etDate() >= p.startDate : false;
  return (
    <div className="flex min-h-screen bg-bg">
      <Sidebar familyHref={familyHref} />
      <div className="min-w-0 flex-1 pb-20 lg:pb-0">
        <header className="sticky top-0 z-30 flex h-[60px] items-center gap-3 border-b border-line bg-card px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <PageTitle />
            <span className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 md:inline-flex ${market.open ? "bg-good-tint text-good-ink" : "bg-card2 text-muted"}`}>
              <span className={`dot ${market.open ? "bg-good" : "bg-faint"}`} /><span className="mono text-[10.5px] font-semibold">{market.label}</span>
            </span>
            {singleBookMode() ? <span className="mono hidden rounded-full bg-card2 px-2.5 py-1 text-[10.5px] font-semibold text-muted sm:inline">PILOT (P) · SINGLE-BOOK</span> : <BookSwitcher book={book} />}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden w-[220px] md:block"><CommandPalette items={items} /></div>
            <ThemeToggle />
            <a href={`/api/export/trades?book=${book}`} className="btn hidden xl:inline-flex" title="Export trades (CSV)"><Download size={15} />Export</a>
            {breaches !== null && (
              <span className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 sm:inline-flex ${breaches ? "bg-bad-tint text-bad-ink" : "bg-good-tint text-good-ink"}`}>
                <ShieldCheck size={13} /><span className="mono text-[10.5px] font-semibold">{breaches} Breach{breaches === 1 ? "" : "es"} · Paper Guard ON</span>
              </span>
            )}
          </div>
        </header>
        <div className="mx-auto max-w-[1440px]">
          {!health.ok && (
            <div className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-bad/30 bg-bad-tint px-4 py-3 text-[13px] text-bad-ink md:mx-6" role="alert">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <div><b>System health: </b>{health.red.join(" · ")} — <Link href="/health" className="underline">details</Link></div>
            </div>
          )}
          {health.amber.length > 0 && (
            <div className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-tint px-4 py-2.5 text-[13px] text-warn-ink md:mx-6" role="status">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <div>{health.amber.join(" · ")} — <Link href="/health" className="underline">details</Link></div>
            </div>
          )}
          {practiceBanner && (
            <div className="mx-4 mt-4 rounded-lg border border-warn/30 bg-warn-tint px-4 py-2.5 text-[13px] text-warn-ink md:mx-6">
              <b>Practice — not the graded account.</b> {pilotStarted ? "The Pilot book is live; switch to Pilot in the top bar." : `The Pilot book starts ${p ? p.startDate : "17 Dec"} at the US open (8:00 pm IST).`}
            </div>
          )}
          <main className="px-4 py-5 md:px-6 md:py-6">{children}</main>
          <footer className="mx-4 mb-6 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-4 text-[11.5px] text-faint md:mx-6">
            <span className="mono font-semibold text-muted">PAPER TRADING ONLY</span>
            <span>Data as of <LocalTime at={health.lastTickAt ? new Date(health.lastTickAt).toISOString() : null} /></span>
            <span>Model {MODEL_ID}</span>
            <span>Sender {senderAddress() || env("GMAIL_ADDRESS") || "not configured"}</span>
            <span>Not investment advice.</span>
          </footer>
        </div>
      </div>
      <MobileNav familyHref={familyHref} />
      <ReasoningHost />
    </div>
  );
}
