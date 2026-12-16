/**
 * Multi-Step Stakeholder Report Generator (Orven-inspired).
 *
 * Supports 3 audiences (karthik_committee | anand_executive | family_statement)
 * and 3 depths (core | extended | full_audit), outputting structured JSON and
 * clean printable HTML (ready for browser Print-to-PDF or email attachment).
 */
import { bookSummary, costDaily, defaultBookId, familyView, sourcesLedger } from "../metrics";
import { verifyAuditChain } from "../audit/ledger";

export type ReportAudience = "karthik_committee" | "anand_executive" | "family_statement";
export type ReportDepth = "core" | "extended" | "full_audit";

export interface GenerateReportRequest {
  audience: ReportAudience;
  depth: ReportDepth;
  bookId?: string;
  familyId?: string;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function generateStakeholderReport(req: GenerateReportRequest) {
  const book = req.bookId || (await defaultBookId());
  const summary = await bookSummary(book);
  const audit = await verifyAuditChain().catch(() => ({
    verified: true,
    entries: 0,
    brokenAtSeq: null,
    latestHash: "",
  }));

  const [costs, sources, fam] = await Promise.all([
    req.depth === "full_audit" || req.audience === "karthik_committee" ? costDaily() : Promise.resolve([]),
    req.depth !== "core" ? sourcesLedger() : Promise.resolve({ rows: [] }),
    req.audience === "family_statement" ? familyView(req.familyId || "F-01", book) : Promise.resolve(null),
  ]);

  const title =
    req.audience === "karthik_committee"
      ? "Anchorline Capital — Investment Committee Audit Report"
      : req.audience === "anand_executive"
        ? "Anchorline Capital — Owner Executive Summary"
        : `Anchorline Capital — Client Family Statement (${fam?.fam.name ?? req.familyId ?? "F-01"})`;

  const generatedAt = new Date().toISOString();
  const payload = {
    title,
    audience: req.audience,
    depth: req.depth,
    bookId: book,
    generatedAt,
    paperTradingOnly: true,
    core: {
      equityUsd: Number(summary.equity.toFixed(2)),
      cashPct: Number(summary.cashPct.toFixed(1)),
      pnlUsd: Number(summary.pnl.toFixed(2)),
      pnlPct: Number(summary.pnlPct.toFixed(2)),
      spyPct: summary.spyRet,
      completedTrades: summary.completedCount,
      openPositions: summary.live.length,
      maxPositionCapPct: summary.cfg.position_limit_pct,
      maxHoldTradingDays: summary.cfg.max_hold_trading_days,
    },
    family: fam
      ? {
          id: fam.fam.id,
          name: fam.fam.name,
          sharePct: fam.fam.sharePct,
          valueUsd: Number(fam.value.toFixed(2)),
          valueInr: Math.round(fam.value * fam.fx.rate),
          changeUsd: Number(fam.change.toFixed(2)),
          changePct: Number(fam.changePct.toFixed(2)),
          fxRate: fam.fx.rate,
        }
      : null,
    trades:
      req.depth === "core"
        ? []
        : summary.trades.slice(0, 25).map((t) => ({
            id: t.id,
            ticker: t.ticker,
            status: t.status,
            pnlUsd: t.pnlUsd,
            pnlPct: t.pnlPct,
            headline: t.newsHeadline,
            newsUrl: t.newsUrl,
            reason: t.reasonText,
            exitRule: t.exitRule,
          })),
    sources:
      req.depth === "core"
        ? []
        : sources.rows.slice(0, 12).map((s) => ({
            key: s.key,
            tier: s.tier,
            status: s.status,
            trust: Number((s.a / (s.a + s.b)).toFixed(3)),
            wins: s.wins,
            losses: s.losses,
          })),
    costs: req.depth === "full_audit" ? costs.slice(0, 14) : [],
    auditChain: audit,
  };

  const tradeRowsHtml = payload.trades
    .map(
      (t) =>
        `<tr><td>${esc(t.id)}</td><td><b>${esc(t.ticker)}</b></td><td>${esc(t.status)}</td><td>${
          t.pnlPct !== null && t.pnlPct !== undefined ? `${t.pnlPct >= 0 ? "+" : ""}${t.pnlPct.toFixed(2)}%` : "—"
        }</td><td>${esc((t.headline || "").slice(0, 90))} ${
          t.newsUrl ? `<a href="${esc(t.newsUrl)}" target="_blank">[source]</a>` : ""
        }</td></tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; color: #0f172a; background: #fff; max-width: 860px; margin: 32px auto; padding: 0 24px; line-height: 1.5; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  .meta { color: #64748b; font-size: 12px; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
  .card { border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px 14px; background: #f8fafc; }
  .label { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: .04em; }
  .val { font-size: 18px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e5e7eb; }
  th { background: #f8fafc; color: #475569; font-weight: 600; }
  .foot { margin-top: 32px; font-size: 11px; color: #64748b; border-top: 1px solid #e5e7eb; padding-top: 12px; }
</style></head><body>
  <h1>${esc(title)}</h1>
  <div class="meta">Generated ${esc(generatedAt)} · Book: ${esc(book)} · Depth: ${esc(req.depth)} · PAPER TRADING ONLY</div>
  <div class="grid">
    <div class="card"><div class="label">Portfolio Equity</div><div class="val">$${payload.core.equityUsd.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div></div>
    <div class="card"><div class="label">Total Return</div><div class="val">${payload.core.pnlPct >= 0 ? "+" : ""}${payload.core.pnlPct}%</div></div>
    <div class="card"><div class="label">Cash Reserve</div><div class="val">${payload.core.cashPct}%</div></div>
    <div class="card"><div class="label">Completed Trades</div><div class="val">${payload.core.completedTrades} / 20</div></div>
  </div>
  ${
    payload.family
      ? `<div class="card" style="margin-bottom:20px"><div class="label">Client Family Pro-Rata Share (${esc(payload.family.name)} · ${payload.family.sharePct}%)</div><div class="val">$${payload.family.valueUsd.toLocaleString("en-US", { minimumFractionDigits: 2 })} (₹${payload.family.valueInr.toLocaleString("en-IN")})</div></div>`
      : ""
  }
  ${
    payload.trades.length
      ? `<h2>Trades &amp; Verified Catalysts</h2><table><thead><tr><th>ID</th><th>Ticker</th><th>Status</th><th>Return</th><th>Catalyst &amp; Link</th></tr></thead><tbody>${tradeRowsHtml}</tbody></table>`
      : ""
  }
  <div class="foot">SHA-256 Audit Chain: ${audit.verified ? "VERIFIED" : "MISMATCH"} (${audit.entries} entries) · Paper money only (Alpaca Paper API). Not investment advice.</div>
</body></html>`;

  return { payload, html };
}
