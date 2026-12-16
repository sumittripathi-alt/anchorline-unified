// Additional free, key-less public sources (added 16 Dec 2026). Every ingester is guarded (failures land in
// source_health, never break a tick) and polled on its own interval from lib/tick.ts.
//  - sec_13d          TRADE   SEC Schedule 13D (activist stake > 5%) → news item, event type `activist_stake`
//  - antitrust        GATE    FTC competition + DOJ Antitrust Division press releases → regulatory caution (R-X10)
//  - clinical_trials  GATE    ClinicalTrials.gov Phase 2/3 trials TERMINATED / SUSPENDED / WITHDRAWN → caution (R-X10)
//  - treasury         CONTEXT US Treasury daily par yield curve (macro brief, Ask)
//  - usaspending      CONTEXT Large federal contract awards (Ask, briefs; never a trade reason)
//  - XBRL fundamentals (on demand, cached 24 h) → Bull/Bear debate context
import { secUserAgent, secretEnv } from "../env";
import { kvGet, kvSet } from "../store";
import { asArray, fetchText, markSource, stripHtml, storeItems, txt, xml, type NewsItemIn } from "./common";
import { cikMap, companyNames, guarded, nameMatcher } from "./feeds";

const DAY = 86_400_000;
const sec = () => ({ "User-Agent": secUserAgent(), "Accept-Encoding": "gzip, deflate" });

// ---------------- regulatory caution flags (shared by antitrust + clinical trials) ----------------
export type Caution = { ticker: string; source: string; title: string; url: string; at: string; until: string };

async function addCautions(list: Caution[]) {
  if (!list.length) return 0;
  const cur = (await kvGet<Record<string, Caution>>("caution:flags"))?.value || {};
  const now = Date.now();
  for (const k of Object.keys(cur)) if (new Date(cur[k].until).getTime() < now) delete cur[k];
  let added = 0;
  for (const c of list) {
    const key = `${c.ticker}|${c.url}`;
    if (!cur[key]) { cur[key] = c; added++; }
  }
  await kvSet("caution:flags", cur);
  return added;
}

/** R-X10: an active regulatory caution (antitrust action or failed/halted late-stage trial) for this ticker, if any. */
export async function regulatoryCaution(ticker: string): Promise<Caution | null> {
  const cur = (await kvGet<Record<string, Caution>>("caution:flags"))?.value || {};
  const now = Date.now();
  return Object.values(cur).find((c) => c.ticker === ticker && new Date(c.until).getTime() > now) ?? null;
}

export async function activeCautions(): Promise<Caution[]> {
  const cur = (await kvGet<Record<string, Caution>>("caution:flags"))?.value || {};
  const now = Date.now();
  return Object.values(cur).filter((c) => new Date(c.until).getTime() > now);
}

// ---------------- SEC Schedule 13D (activist stakes) ----------------
// getcurrent lists each filing twice: "(Subject)" = the company, "(Filed by)" = the investor. Form type is
// "SCHEDULE 13D" since Dec 2024 (older filings: "SC 13D"). Amendments (/A) are skipped: only new stakes are catalysts.
export type Sched13dRow = { link: string; company: string; cik: string; role: "Subject" | "Filed by"; updated: string; amend: boolean };

export function parse13dAtom(body: string): Sched13dRow[] {
  const feed = xml.parse(body);
  return (asArray(feed?.feed?.entry) as Record<string, unknown>[]).map((e) => {
    const title = txt(e.title);
    const m = title.match(/^(?:SCHEDULE 13D|SC 13D)(\/A)?\s+-\s+(.+?)\s+\((\d{10})\)\s+\((Subject|Filed by)\)/);
    return m ? {
      link: (e.link as Record<string, string>)?.["@_href"] || "", company: m[2], cik: String(Number(m[3])),
      role: m[4] as "Subject" | "Filed by", updated: txt(e.updated), amend: !!m[1],
    } : null;
  }).filter((x): x is Sched13dRow => !!x && !!x.link);
}

export function pair13d(rows: Sched13dRow[]) {
  const byLink = new Map<string, { subject?: Sched13dRow; filer?: Sched13dRow }>();
  for (const r of rows) {
    if (r.amend) continue;
    const g = byLink.get(r.link) || {};
    if (r.role === "Subject") g.subject = r; else g.filer = r;
    byLink.set(r.link, g);
  }
  return [...byLink.entries()].filter(([, g]) => g.subject).map(([link, g]) => ({ link, subject: g.subject!, filer: g.filer?.company ?? "an investor" }));
}

export function ingestSec13d() {
  return guarded("sec_13d", async () => {
    const rows: Sched13dRow[] = [];
    for (const type of ["SCHEDULE%2013D", "SC%2013D"]) {
      try { rows.push(...parse13dAtom(await fetchText(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=${type}&owner=include&count=80&output=atom`, sec(), 12000))); } catch { /* the other spelling may still work */ }
    }
    const map = await cikMap();
    const seen = new Set((await kvGet<string[]>("sec13d:seen"))?.value || []);
    const out: NewsItemIn[] = [];
    for (const p of pair13d(rows)) {
      if (seen.has(p.link)) continue;
      seen.add(p.link);
      const tk = map[p.subject.cik]?.ticker;
      if (!tk) continue;
      out.push({
        channel: "sec_13d", publisher: "SEC EDGAR", author: p.filer, url: p.link,
        publishedAt: new Date(p.subject.updated || Date.now()), tickers: [tk],
        headline: `${p.filer} discloses an activist stake of more than 5% in ${p.subject.company} (Schedule 13D)`,
        bodyText: `${p.filer} filed a Schedule 13D with the SEC reporting beneficial ownership of more than 5% of ${p.subject.company} (${tk}). A Schedule 13D (not 13G) is filed by holders who may seek to influence management or control.`,
        raw: { form: "SCHEDULE 13D", subjectCik: p.subject.cik, filer: p.filer },
      });
    }
    await kvSet("sec13d:seen", [...seen].slice(-400));
    return storeItems(out);
  });
}

// ---------------- Antitrust (FTC competition + DOJ Antitrust Division) ----------------
const ANTITRUST_FEEDS = [
  { source: "FTC", url: "https://www.ftc.gov/feeds/press-release-competition.xml" },
  { source: "DOJ Antitrust", url: "https://www.justice.gov/atr/rss/atr_press.xml" },
];
// Only actions that threaten a deal or a business, not routine early-termination or guidance notices.
const ANTITRUST_RE = /\b(sues? to block|challeng\w*|lawsuit|complaint|block\w*|abandon\w*|second request|consent order|divest\w*|monopol\w*|antitrust (suit|action|lawsuit)|charges?|indict\w*|price[- ]fixing|bid[- ]rigging)\b/i;

export function ingestAntitrust() {
  return guarded("antitrust", async () => {
    const match = nameMatcher(await companyNames());
    const cautions: Caution[] = []; const latest: { source: string; title: string; url: string; at: string; tickers: string[] }[] = [];
    let ok = 0;
    for (const f of ANTITRUST_FEEDS) {
      let items: Record<string, unknown>[] = [];
      try { items = asArray(xml.parse(await fetchText(f.url, { "User-Agent": secUserAgent() }, 12000))?.rss?.channel?.item) as Record<string, unknown>[]; ok++; } catch { continue; }
      for (const it of items.slice(0, 25)) {
        const title = stripHtml(txt(it.title)); const desc = stripHtml(txt(it.description));
        const at = new Date(txt(it.pubDate) || Date.now());
        if (Date.now() - at.getTime() > 7 * DAY) continue;
        const url = (txt(it.link) || txt(it.guid)).replace(/^http:/, "https:");
        const tickers = match(`${title} ${desc}`, 3);
        latest.push({ source: f.source, title, url, at: at.toISOString(), tickers });
        if (!tickers.length || !ANTITRUST_RE.test(`${title} ${desc}`)) continue;
        for (const t of tickers) cautions.push({ ticker: t, source: f.source, title, url, at: at.toISOString(), until: new Date(at.getTime() + 5 * DAY).toISOString() });
      }
    }
    if (!ok) throw new Error("FTC and DOJ antitrust feeds both unavailable");
    await kvSet("antitrust:latest", latest.slice(0, 20));
    await addCautions(cautions);
    return latest.length;
  });
}

// ---------------- ClinicalTrials.gov (late-stage trial failures) ----------------
type CtStudy = { protocolSection?: { identificationModule?: { nctId?: string; briefTitle?: string }; statusModule?: { overallStatus?: string; lastUpdatePostDateStruct?: { date?: string }; whyStopped?: string }; sponsorCollaboratorsModule?: { leadSponsor?: { name?: string; class?: string } }; designModule?: { phases?: string[] } } };

export function ctUrl(sinceIso: string) {
  const q = new URLSearchParams({
    "filter.overallStatus": "TERMINATED|SUSPENDED|WITHDRAWN",
    "filter.advanced": `(AREA[Phase]PHASE2 OR AREA[Phase]PHASE3) AND AREA[LeadSponsorClass]INDUSTRY AND AREA[LastUpdatePostDate]RANGE[${sinceIso},MAX]`,
    sort: "LastUpdatePostDate:desc", pageSize: "50", format: "json",
  });
  return `https://clinicaltrials.gov/api/v2/studies?${q}`;
}

export function ingestClinicalTrials() {
  return guarded("clinical_trials", async () => {
    const since = new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10);
    const j = JSON.parse(await fetchText(ctUrl(since), { Accept: "application/json" }, 15000)) as { studies?: CtStudy[] };
    const match = nameMatcher(await companyNames());
    const cautions: Caution[] = [];
    for (const s of j.studies || []) {
      const p = s.protocolSection; const id = p?.identificationModule?.nctId; const sponsor = p?.sponsorCollaboratorsModule?.leadSponsor?.name;
      if (!id || !sponsor) continue;
      const tickers = match(sponsor, 1);
      if (!tickers.length) continue;
      const at = p?.statusModule?.lastUpdatePostDateStruct?.date || since;
      const status = p?.statusModule?.overallStatus || "STOPPED";
      const why = p?.statusModule?.whyStopped ? ` — ${p.statusModule.whyStopped.slice(0, 120)}` : "";
      cautions.push({
        ticker: tickers[0], source: "ClinicalTrials.gov", url: `https://clinicaltrials.gov/study/${id}`,
        title: `${sponsor}: ${(p?.designModule?.phases || []).join("/")} trial ${status.toLowerCase()} — ${p?.identificationModule?.briefTitle?.slice(0, 120) ?? id}${why}`,
        at: new Date(at).toISOString(), until: new Date(new Date(at).getTime() + 3 * DAY).toISOString(),
      });
    }
    await addCautions(cautions);
    return cautions.length;
  });
}

// ---------------- US Treasury daily par yield curve (context) ----------------
export function parseTreasuryXml(body: string) {
  const feed = xml.parse(body);
  const entries = asArray(feed?.feed?.entry) as Record<string, unknown>[];
  const rows = entries.map((e) => {
    const p = ((e.content as Record<string, unknown>)?.["m:properties"] || {}) as Record<string, unknown>;
    const n = (k: string) => { const v = Number(txt(p[`d:${k}`])); return Number.isFinite(v) && txt(p[`d:${k}`]) !== "" ? v : null; };
    return { date: txt(p["d:NEW_DATE"]).slice(0, 10), y3m: n("BC_3MONTH"), y2: n("BC_2YEAR"), y10: n("BC_10YEAR"), y30: n("BC_30YEAR") };
  }).filter((r) => r.date);
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

export function refreshTreasury() {
  return guarded("treasury", async () => {
    const yr = new Date().getUTCFullYear();
    const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${yr}`;
    const rows = parseTreasuryXml(await fetchText(url, { "User-Agent": secUserAgent() }, 15000));
    const last = rows[rows.length - 1]; const prev = rows[rows.length - 2];
    if (!last) throw new Error("no yield rows");
    const curve = last.y10 !== null && last.y2 !== null ? +(last.y10 - last.y2).toFixed(2) : null;
    await kvSet("macro:treasury", { ...last, spread10y2y: curve, inverted: curve !== null && curve < 0, d10y: prev && last.y10 !== null && prev.y10 !== null ? +(last.y10 - prev.y10).toFixed(2) : null, source: url });
    return 1;
  });
}

// ---------------- USAspending large federal awards (context) ----------------
export function refreshUsaspending() {
  return guarded("usaspending", async () => {
    const end = new Date(); const start = new Date(Date.now() - 7 * DAY);
    const res = await fetch("https://api.usaspending.gov/api/v2/search/spending_by_award/", {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": secUserAgent() }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        filters: { award_type_codes: ["A", "B", "C", "D"], time_period: [{ start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10) }], award_amounts: [{ lower_bound: 100_000_000 }] },
        fields: ["Award ID", "Recipient Name", "Award Amount", "Awarding Agency", "generated_internal_id"],
        sort: "Award Amount", order: "desc", limit: 25, page: 1,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} usaspending`);
    const j = (await res.json()) as { results?: Record<string, unknown>[] };
    const match = nameMatcher(await companyNames());
    const awards = (j.results || []).map((r) => {
      const recipient = String(r["Recipient Name"] ?? "");
      return { recipient, amount: Number(r["Award Amount"] ?? 0), agency: String(r["Awarding Agency"] ?? ""), awardId: String(r["Award ID"] ?? ""),
        url: `https://www.usaspending.gov/award/${encodeURIComponent(String(r.generated_internal_id ?? ""))}`, tickers: match(recipient, 1) };
    });
    await kvSet("context:awards", awards);
    return awards.length;
  });
}

// ---------------- SEC XBRL fundamentals (on demand, debate context) ----------------
const CONCEPTS: Record<string, string[]> = {
  revenue: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"],
  netIncome: ["NetIncomeLoss"],
  cash: ["CashAndCashEquivalentsAtCarryingValue"],
  longTermDebt: ["LongTermDebtNoncurrent", "LongTermDebt"],
};
type ConceptJson = { units?: Record<string, { end: string; val: number; form: string; fp?: string; fy?: number }[]> };

export type Fundamentals = { ticker: string; asOf: string | null; revenue: number | null; netIncome: number | null; cash: number | null; longTermDebt: number | null; source: string };

export function latestValue(j: ConceptJson): { end: string; val: number } | null {
  const rows = (j.units?.USD || []).filter((r) => /^10-[KQ]/.test(r.form));
  if (!rows.length) return null;
  rows.sort((a, b) => a.end.localeCompare(b.end));
  const r = rows[rows.length - 1];
  return { end: r.end, val: r.val };
}

/** Latest SEC-filed revenue / net income / cash / long-term debt for a ticker; cached 24 h; null if unavailable. */
export async function fundamentals(ticker: string, budgetMs = 6000): Promise<Fundamentals | null> {
  const key = `xbrl:${ticker}`;
  const c = await kvGet<Fundamentals | null>(key);
  if (c && Date.now() - new Date(c.updatedAt).getTime() < DAY) return c.value;
  const map = await cikMap();
  const cik = Object.entries(map).find(([, v]) => v.ticker === ticker)?.[0];
  if (!cik) { await kvSet(key, null); return null; }
  const cik10 = cik.padStart(10, "0");
  const deadline = Date.now() + budgetMs;
  const out: Fundamentals = { ticker, asOf: null, revenue: null, netIncome: null, cash: null, longTermDebt: null, source: `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik10}.json` };
  for (const [field, names] of Object.entries(CONCEPTS)) {
    for (const n of names) {
      if (Date.now() > deadline) break;
      try {
        const j = JSON.parse(await fetchText(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik10}/us-gaap/${n}.json`, sec(), 4000)) as ConceptJson;
        const v = latestValue(j);
        if (v) { (out as Record<string, unknown>)[field] = v.val; if (!out.asOf || v.end > out.asOf) out.asOf = v.end; break; }
      } catch { /* concept not reported under this name */ }
    }
  }
  await kvSet(key, out);
  return out;
}

// ---------------- Financial Modeling Prep (optional key, free plan: 250 calls/day) ----------------
// Called only for debate candidates (score ≥ 60), cached 24 h per ticker → at most 2 calls per new ticker per day.
// Uses the /stable endpoints (legacy /api/v3 needs a paid legacy subscription).
export type FmpContext = { ticker: string; peTTM: number | null; netMarginTTM: number | null; debtToEquityTTM: number | null; lastEps: { date: string; actual: number | null; estimate: number | null; surprisePct: number | null } | null };

export function fmpSurprise(rows: { date?: string; epsActual?: number | null; epsEstimated?: number | null }[]) {
  const done = rows.filter((r) => r.date && r.epsActual !== null && r.epsActual !== undefined).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const r = done[0]; if (!r) return null;
  const est = r.epsEstimated ?? null; const act = r.epsActual ?? null;
  return { date: String(r.date), actual: act, estimate: est, surprisePct: act !== null && est !== null && est !== 0 ? +(((act - est) / Math.abs(est)) * 100).toFixed(1) : null };
}

export async function fmpContext(ticker: string): Promise<FmpContext | null> {
  const key = secretEnv("FMP_API_KEY");
  if (!key) return null;
  const ck = `fmp:${ticker}`;
  const c = await kvGet<FmpContext | null>(ck);
  if (c && Date.now() - new Date(c.updatedAt).getTime() < DAY) return c.value;
  const get = async (path: string) => JSON.parse(await fetchText(`https://financialmodelingprep.com/stable/${path}&apikey=${encodeURIComponent(key)}`, { Accept: "application/json" }, 5000)) as unknown;
  try {
    const [ratios, earnings] = await Promise.all([
      get(`ratios-ttm?symbol=${encodeURIComponent(ticker)}`).catch(() => []),
      get(`earnings?symbol=${encodeURIComponent(ticker)}&limit=6`).catch(() => []),
    ]);
    const r = (Array.isArray(ratios) ? ratios[0] : null) as Record<string, number> | null;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toFixed(3) : null);
    const out: FmpContext = {
      ticker,
      peTTM: num(r?.priceToEarningsRatioTTM ?? r?.peRatioTTM),
      netMarginTTM: num(r?.netProfitMarginTTM),
      debtToEquityTTM: num(r?.debtToEquityRatioTTM ?? r?.debtEquityRatioTTM),
      lastEps: fmpSurprise(Array.isArray(earnings) ? earnings as { date?: string; epsActual?: number | null; epsEstimated?: number | null }[] : []),
    };
    await kvSet(ck, out);
    await markSource("fmp", true, 1);
    return out;
  } catch (e) {
    await markSource("fmp", false, 0, (e as Error).message.replace(/apikey=[^&\s]+/gi, "apikey=***").slice(0, 160));
    return null;
  }
}
