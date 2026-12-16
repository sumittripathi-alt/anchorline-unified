import { describe, expect, it } from "vitest";
import { forget, noiseWeight, outcomeScore, updateBeta } from "@/lib/learning/trust";

describe("V3 P0-8 learning refinements", () => {
  it("Tier B (4,3), excess −6% → s 0 → (4, 4.25), mean .485", () => {
    const s = outcomeScore(-6); expect(s).toBe(0);
    const u = updateBeta(4, 3, s, noiseWeight(-6));
    expect([u.a, u.b, +(u.a / (u.a + u.b)).toFixed(3)]).toEqual([4, 4.25, 0.485]);
  });
  it("excess +4% → s 1 → (5, 3), mean .625", () => {
    const u = updateBeta(4, 3, outcomeScore(4), noiseWeight(4));
    expect([u.a, u.b, u.a / (u.a + u.b)]).toEqual([5, 3, 0.625]);
  });
  it("partial calls: s 0.25 adds 1.25 × (0.75) to b; s 0.75 is a right call (no multiplier)", () => {
    expect(updateBeta(4, 3, 0.25, 1)).toEqual({ a: 4.25, b: 3 + 1.25 * 0.75 });
    expect(updateBeta(4, 3, 0.75, 1)).toEqual({ a: 4.75, b: 3.25 });
  });
  it("forgetting: only once n ≥ 3, shrinks evidence 3% toward the prior", () => {
    expect(forget(6, 4, 4, 3, 2)).toEqual({ a: 6, b: 4 });
    const f = forget(6, 4, 4, 3, 3);
    expect(+f.a.toFixed(4)).toBe(5.94); expect(+f.b.toFixed(4)).toBe(3.97);
  });
});
