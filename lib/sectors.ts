// Finnhub industry → GICS-style sector → SPDR sector ETF (benchmark for learning).
const MAP: [RegExp, string][] = [
  [/semiconductor|technology|software|hardware|computer|internet|electronic|it services|communications equipment/i, "Technology"],
  [/bank|financial|insurance|capital markets|diversified financ|brokerage|asset management|consumer finance/i, "Financials"],
  [/pharma|biotech|health|medical|life sciences|hospital|drug/i, "Health Care"],
  [/oil|gas|energy|coal|petroleum|pipeline/i, "Energy"],
  [/aerospace|defense|machinery|industrial|construction|engineering|airlines|logistics|transport|building|electrical equipment|trading companies|road|rail|marine|commercial services|professional services/i, "Industrials"],
  [/retail|auto|hotel|restaurant|leisure|textile|apparel|luxury|consumer products|household durables|distributors|diversified consumer|homebuild/i, "Consumer Discretionary"],
  [/food|beverage|tobacco|personal products|household products|grocery|staples/i, "Consumer Staples"],
  [/utilit|power|water/i, "Utilities"],
  [/chemical|metals|mining|steel|paper|packaging|materials|gold|aluminum/i, "Materials"],
  [/real estate|reit/i, "Real Estate"],
  [/media|telecom|entertainment|communication|wireless|cable|publishing/i, "Communication Services"],
];
const ETF: Record<string, string> = {
  Technology: "XLK", Financials: "XLF", "Health Care": "XLV", Energy: "XLE", Industrials: "XLI",
  "Consumer Discretionary": "XLY", "Consumer Staples": "XLP", Utilities: "XLU", Materials: "XLB", "Real Estate": "XLRE", "Communication Services": "XLC",
};
export function sectorOf(industry?: string | null): string | null {
  if (!industry) return null;
  for (const [re, s] of MAP) if (re.test(industry)) return s;
  return null;
}
export function sectorEtf(sector: string | null) { return sector ? ETF[sector] ?? "SPY" : "SPY"; }
