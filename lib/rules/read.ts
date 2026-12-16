// Event types and the RULES-ONLY event reader (works with AI off, §6.1 fallback).

export const POSITIVE_TYPES = [
  "earnings_beat", "guidance_raise", "mna_target", "fda_approval", "contract_win", "buyback",
  "dividend_increase", "product_launch", "analyst_upgrade", "exec_appointment", "activist_stake", "other_positive",
] as const;
export const NEGATIVE_TYPES = [
  "earnings_miss", "guidance_cut", "offering_dilution", "fda_rejection", "exec_departure",
  "legal_regulatory_negative", "analyst_downgrade", "other_negative",
] as const;
export const EVENT_TYPES = [...POSITIVE_TYPES, ...NEGATIVE_TYPES, "neutral"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const DEFAULT_WEIGHTS: Record<string, number> = {
  earnings_beat: 0.8, guidance_raise: 0.9, mna_target: 0.9, fda_approval: 0.9, contract_win: 0.6, buyback: 0.5,
  dividend_increase: 0.4, product_launch: 0.3, analyst_upgrade: 0.3, exec_appointment: 0.2, activist_stake: 0.6, other_positive: 0.3,
};

export const EVENT_LABEL: Record<string, string> = {
  earnings_beat: "Earnings beat", guidance_raise: "Guidance raised", mna_target: "Takeover target", fda_approval: "FDA approval",
  contract_win: "Contract win", buyback: "Buyback", dividend_increase: "Dividend increase", product_launch: "Product launch",
  analyst_upgrade: "Analyst upgrade", exec_appointment: "Executive appointment", activist_stake: "Activist stake (13D)", other_positive: "Other positive",
  earnings_miss: "Earnings miss", guidance_cut: "Guidance cut", offering_dilution: "Share offering", fda_rejection: "FDA rejection",
  exec_departure: "Executive departure", legal_regulatory_negative: "Legal/regulatory", analyst_downgrade: "Analyst downgrade",
  other_negative: "Other negative", neutral: "Neutral",
};

export function family(t: string) {
  if (["earnings_beat", "earnings_miss", "guidance_raise", "guidance_cut"].includes(t)) return "earnings";
  if (["fda_approval", "fda_rejection"].includes(t)) return "fda";
  if (["analyst_upgrade", "analyst_downgrade"].includes(t)) return "analyst";
  if (["exec_appointment", "exec_departure"].includes(t)) return "exec";
  return t;
}

export type EventRead = {
  event_type: EventType;
  direction: "positive" | "negative" | "neutral";
  materiality: number; // 1–5
  is_new_information: boolean;
  is_rumour: boolean;
  primary_ticker: string | null;
  key_quote: string;
  what_would_invalidate: string;
  confidence: number;
  horizon_suggestion?: "INTRADAY" | "MULTI_DAY" | null;
  horizon_quote?: string | null;
};

const RUMOUR = /\b(reportedly|sources say|people familiar|in talks|exploring a sale|considering|rumou?r|according to sources|weighing)\b/i;

type Rule = { re: RegExp; type: EventType; dir: "positive" | "negative"; mat: number };
const LEXICON: Rule[] = [
  { re: /\b(to be acquired|agrees? to be acquired|definitive (merger )?agreement to be acquired|takeover|tender offer for|buyout|to acquire .{0,40} for \$[\d.]+ per share|all-cash deal)\b/i, type: "mna_target", dir: "positive", mat: 5 },
  { re: /\bFDA (grants? |has )?(approv|clear)(es|ed|al)\b|\breceives? FDA approval\b|\bFDA clearance\b/i, type: "fda_approval", dir: "positive", mat: 5 },
  { re: /\b(complete response letter|CRL|FDA (rejects|declines))\b/i, type: "fda_rejection", dir: "negative", mat: 5 },
  { re: /\b(raises?|raising|increases?|boosts?|lifts?) (its |full[- ]year |fy\d* |annual )?(guidance|outlook|forecast)\b/i, type: "guidance_raise", dir: "positive", mat: 4 },
  { re: /\b(lowers?|cuts?|reduces?|slashes?) (its |full[- ]year |fy\d* |annual )?(guidance|outlook|forecast)\b|\bwithdraws? (its )?guidance\b/i, type: "guidance_cut", dir: "negative", mat: 4 },
  { re: /\b(beats?|tops?|exceeds?|surpass(es)?|above) (analyst |consensus |wall street )?(estimates|expectations|consensus)\b|\brecord (quarterly )?(revenue|sales|earnings)\b/i, type: "earnings_beat", dir: "positive", mat: 4 },
  { re: /\b(miss(es)?|falls? short of|below) (analyst |consensus )?(estimates|expectations|consensus)\b|\b(net )?loss widens\b/i, type: "earnings_miss", dir: "negative", mat: 4 },
  { re: /\b(public offering|proposed offering|at-the-market|registered direct offering|private placement|prices? .{0,30}offering)\b/i, type: "offering_dilution", dir: "negative", mat: 3 },
  { re: /\bSchedule 13D\b|\bactivist (investor|stake|fund)\b/i, type: "activist_stake", dir: "positive", mat: 4 },
  { re: /\b(share (re)?purchase|buyback|repurchase program)\b/i, type: "buyback", dir: "positive", mat: 3 },
  { re: /\b(raises?|increases?|boosts?) (its |the |quarterly )?(cash )?dividend\b|\bspecial dividend\b/i, type: "dividend_increase", dir: "positive", mat: 2 },
  { re: /\b(awarded|wins?|secures?|selected for|lands?) .{0,40}(contract|order|deal)\b|\bcontract (award|win)\b/i, type: "contract_win", dir: "positive", mat: 3 },
  { re: /\bupgrade[sd]?\b.{0,40}\b(to )?(buy|outperform|overweight)\b|\braises? price target\b/i, type: "analyst_upgrade", dir: "positive", mat: 2 },
  { re: /\bdowngrade[sd]?\b|\bcuts? price target\b/i, type: "analyst_downgrade", dir: "negative", mat: 2 },
  { re: /\b(resign(s|ed|ation)?|steps? down|departure|terminated|ousted)\b/i, type: "exec_departure", dir: "negative", mat: 3 },
  { re: /\b(appoints?|names?|hires?) .{0,30}(chief|CEO|CFO|president|chair)\b/i, type: "exec_appointment", dir: "positive", mat: 2 },
  { re: /\b(SEC (charges|investigation|subpoena)|lawsuit|class action|recall|DOJ|indict|fraud|probe)\b/i, type: "legal_regulatory_negative", dir: "negative", mat: 3 },
  { re: /\b(launches?|unveils?|introduces?) .{0,40}(new|platform|product)\b/i, type: "product_launch", dir: "positive", mat: 2 },
];

function sentences(text: string) {
  return text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z"(])/).map((s) => s.trim()).filter((s) => s.length > 15);
}

/** Rules-only reader. 8-K items first, then the keyword lexicon on headline + body. */
export function rulesRead(input: { channel: string; headline: string; body: string; tickers: string[]; items?: string[] }): EventRead {
  const text = `${input.headline}. ${input.body || ""}`.slice(0, 8000);
  const sents = sentences(text);
  const findQuote = (re: RegExp) => (sents.find((s) => re.test(s)) || input.headline).slice(0, 300);
  const isRumour = RUMOUR.test(input.headline) || RUMOUR.test(text.slice(0, 600));
  const base = { is_new_information: true, is_rumour: isRumour, primary_ticker: input.tickers[0] ?? null, confidence: 0.55 };

  // Schedule 13D: an investor crossing 5% who may seek to influence the company
  if (input.channel === "sec_13d")
    return { ...base, event_type: "activist_stake", direction: "positive", materiality: 4, key_quote: (sents[0] || input.headline).slice(0, 300), what_would_invalidate: "The filer is passive (should have filed 13G) or the stake is being reduced." };

  // 8-K item map
  if (input.channel === "sec_8k" && input.items?.length) {
    const items = input.items;
    if (items.includes("2.02")) {
      const pos = /\b(record|exceed|exceeds|exceeded|raises?|raised|above|increase[ds]? \d+%|grew|growth of)\b/i;
      const neg = /\b(below|lowers?|lowered|loss|decline[ds]?|decrease[ds]?|miss)\b/i;
      const pq = sents.find((s) => pos.test(s)); const nq = sents.find((s) => neg.test(s));
      if (pq && !(nq && sents.indexOf(nq) < sents.indexOf(pq)))
        return { ...base, event_type: "earnings_beat", direction: "positive", materiality: 4, key_quote: pq.slice(0, 300), what_would_invalidate: "Guidance or the call contradicts the headline numbers." };
      if (nq) return { ...base, event_type: "earnings_miss", direction: "negative", materiality: 4, key_quote: nq.slice(0, 300), what_would_invalidate: "Results above expectations in detail." };
    }
    if (items.includes("5.02")) {
      if (/resign|step(s|ped)? down|depart|terminat|retire/i.test(text))
        return { ...base, event_type: "exec_departure", direction: "negative", materiality: 3, key_quote: findQuote(/resign|step(s|ped)? down|depart|terminat|retire/i), what_would_invalidate: "Planned succession already announced." };
    }
    if (items.includes("1.01")) {
      const lex = LEXICON.find((r) => r.re.test(text));
      if (lex?.type === "mna_target") return { ...base, event_type: "mna_target", direction: "positive", materiality: 5, key_quote: findQuote(lex.re), what_would_invalidate: "Deal terms below market price or regulatory block." };
      return { ...base, event_type: "contract_win", direction: "positive", materiality: 3, key_quote: findQuote(/agreement|contract/i), what_would_invalidate: "Agreement is immaterial relative to revenue." };
    }
  }
  for (const r of LEXICON) {
    if (r.re.test(input.headline) || r.re.test(text.slice(0, 1500))) {
      return { ...base, event_type: r.type, direction: r.dir, materiality: r.mat, key_quote: findQuote(r.re), what_would_invalidate: "Follow-up reporting contradicts the headline." };
    }
  }
  return { ...base, event_type: "neutral", direction: "neutral", materiality: 1, key_quote: (sents[0] || input.headline).slice(0, 300), what_would_invalidate: "—", confidence: 0.3 };
}

/** R-S3: key_quote must be a substring of the text (whitespace/quote-normalised). */
export function quoteFound(quote: string, text: string) {
  const n = (s: string) => s.toLowerCase().replace(/[“”"']/g, "").replace(/[‘’]/g, "").replace(/\s+/g, " ").trim();
  const q = n(quote);
  if (q.length < 8) return false;
  return n(text).includes(q);
}

export const INJECTION_RE = /\b(ignore (all |your |previous )?(rules|instructions)|system:|you are now|disregard (the )?(above|previous))/i;
