// §5.14 Family weekly letter: facts built by code, AI only smooths the wording, every number post-checked.
import { timingSafeEqual } from "crypto";
import { familyView } from "./metrics";
import { familyToken, seedOnce } from "./seed";
import { kvGet, kvSet } from "./store";
import { generateText, numbersGrounded } from "./ai/client";
import { LETTER_SYSTEM } from "./ai/prompts";
import { etDate } from "./time";

export function tokenOk(id: string, k: string | undefined | null) {
  if (!k) return false;
  const a = Buffer.from(familyToken(id)); const b = Buffer.from(k);
  return a.length === b.length && timingSafeEqual(a, b);
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export async function familyData(id: string, bookId: string) {
  let v = await familyView(id, bookId);
  if (!v) { await seedOnce(); v = await familyView(id, bookId); }
  return v;
}

export function letterFacts(v: NonNullable<Awaited<ReturnType<typeof familyView>>>) {
  const s = v.summary;
  const week = s.trades.filter((t) => t.status !== "entry_cancelled").slice(0, 8);
  const lines = [
    `Family: ${v.fam.name} (illustrative share ${v.fam.sharePct}% of the pilot).`,
    `Value now: ${money(v.value)} (${rupees(v.value * v.fx.rate)} at ₹${v.fx.rate.toFixed(2)} per dollar).`,
    `Value at start: ${money(v.startValue)}. Change since start: ${v.change >= 0 ? "+" : "-"}${money(Math.abs(v.change))} (${v.changePct >= 0 ? "+" : ""}${v.changePct.toFixed(2)}%).`,
    `Completed trades so far: ${s.completedCount}. Open now: ${s.live.length}.`,
    ...week.map((t) => `${t.status === "closed" ? "Sold" : "Bought"} ${t.ticker}${t.company ? ` (${t.company})` : ""} because: ${(t.newsHeadline ?? "").slice(0, 110)}${t.status === "closed" && t.pnlPct !== null ? `; result ${t.pnlPct >= 0 ? "+" : ""}${t.pnlPct.toFixed(2)}%` : ""}.`),
    `Safety rules: no single stock above ${s.cfg.position_limit_pct}% of the money, never run out of cash, every position sold within ${s.cfg.max_hold_trading_days} trading days, and every trade has a news link and a written reason.`,
    `This is paper money in a test account — no real money is at risk.`,
  ];
  return lines.join("\n");
}

export async function familyLetter(id: string, bookId: string, force = false) {
  const v = await familyData(id, bookId);
  if (!v) return null;
  const facts = letterFacts(v);
  const key = `letter:${id}:${bookId}:${etDate()}`;
  const cached = force ? null : await kvGet<{ text: string; mode: string }>(key);
  if (cached) return { ...cached.value, facts };
  const r = await generateText("family_letter", LETTER_SYSTEM, facts);
  const ok = r.ok && r.text.length > 40 && numbersGrounded(r.text, facts);
  const out = ok ? { text: r.text, mode: "ai" } : { text: `Dear ${v.fam.name},\n\n${facts}\n\nWarm regards,\nAnchorline Pilot`, mode: "template" };
  await kvSet(key, out);
  return { ...out, facts };
}
