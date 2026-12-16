// §9c learning maths. Pure and deterministic.

export function outcomeScore(excessPct: number) {
  // s = clamp(0.5 + excess / 8%, 0, 1); excess in percent units
  return Math.max(0, Math.min(1, 0.5 + excessPct / 8));
}
export function noiseWeight(excessPct: number) {
  return Math.abs(excessPct) < 0.5 ? 0.5 : 1;
}

/** V3 P0-8: losses count 1.25× — a wrong call (s < 0.5) adds 1.25 × w × (1 − s) to b; a right call adds w × s to a. */
export const LOSS_WEIGHT = 1.25;
/** V3 P0-8: old results fade 3% per update once a source has n ≥ 3 outcomes. */
export const FORGET = 0.97;
export function updateBeta(a: number, b: number, s: number, w: number) {
  return { a: a + w * s, b: b + (s < 0.5 ? LOSS_WEIGHT : 1) * w * (1 - s) };
}
/** Shrink evidence toward the prior before an update (only once n ≥ 3). */
export function forget(a: number, b: number, priorA: number, priorB: number, n: number) {
  if (n < 3) return { a, b };
  return { a: priorA + FORGET * (a - priorA), b: priorB + FORGET * (b - priorB) };
}

export type Status = "trusted" | "neutral" | "probation" | "red_flag";
export function statusFor(mean: number, n: number, consecutiveWrong: number): Status {
  if (mean < 0.35 || consecutiveWrong >= 3) return "red_flag";
  if (mean < 0.45) return "probation";
  if (mean >= 0.65 && n >= 3) return "trusted";
  return "neutral";
}
export const isWrong = (s: number) => s < 0.3;

export const STATUS_ICON: Record<string, string> = { trusted: "⭐", neutral: "⚪", probation: "🟠", red_flag: "🔴" };
export const STATUS_LABEL: Record<string, string> = { trusted: "Trusted", neutral: "Neutral", probation: "Probation", red_flag: "Red-flagged" };
