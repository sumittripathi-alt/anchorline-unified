import { describe, it, expect } from "vitest";
import { runGolden } from "../lib/golden";

describe("rules golden set (§11.1, §11.2 pure parts)", () => {
  for (const r of runGolden()) {
    it(`${r.id} ${r.name}`, () => { expect(r.got).toBe(r.expected); });
  }
});

import { scoreSignal as scoreV2, NEAR_MISS_BAND, RULES_VERSION } from "../lib/rules/score";
describe("v2 scoring rules (P0-1)", () => {
  const base = { trust: 0.6, eventWeight: 0.9, materiality: 4, hasTierA: true, independentPublishers: 2, insiderBuy: false, movePct: 2, relVol: 3, attentionSpike: false, ageMinutes: 10, sincePrevClose: true, isRumour: false, earningsContradiction: false };
  it("risk-off no longer subtracts points (sizes are halved elsewhere)", () => {
    expect(RULES_VERSION).toBe(2);
    expect(scoreV2({ ...base, riskOff: true }).total).toBe(scoreV2({ ...base, riskOff: false }).total);
    expect(scoreV2({ ...base, riskOff: true }).penalties).toBe(0);
  });
  it("rumour and earnings contradiction penalties still apply", () => {
    expect(scoreV2({ ...base, riskOff: false, isRumour: true }).penalties).toBe(-20);
  });
  it("near-miss band is 15 points", () => { expect(NEAR_MISS_BAND).toBe(15); });
});

import { scoreSignal as score5, maxAvailable as max5, rescale as rescale5, feedNote } from "@/lib/rules/score";
describe("P0-5 score out of what's available", () => {
  const base = { trust: 0.67, eventWeight: 0.8, materiality: 4, hasTierA: true, independentPublishers: 2, insiderBuy: false, movePct: 3, relVol: 2.5, attentionSpike: false, ageMinutes: 20, sincePrevClose: true, isRumour: false, riskOff: false, earningsContradiction: false };
  it("raw 55.2 of 92 → 60.0", () => {
    expect(max5()).toBe(92);
    expect(rescale5(55.2, 92)).toBe(60);
  });
  it("feeds off → rescaled out of 92 with the Why-panel note", () => {
    const s = score5(base);
    expect(s.maxAvailable).toBe(92);
    expect(s.total).toBeCloseTo(77.25 / 0.92, 1);
    expect(s.notes).toContain("scored out of 92 (insider and attention feeds off), rescaled");
  });
  it("a feed switched on counts normally", () => {
    expect(max5({ insider: true, attention: false })).toBe(97);
    expect(feedNote({ insider: true, attention: false })).toBe("scored out of 97 (attention feed off), rescaled");
    const all = score5({ ...base, insiderBuy: true, attentionSpike: true, feeds: { insider: true, attention: true } });
    expect(all.rescaled).toBe(false);
    expect(all.total).toBe(all.raw);
  });
});

import { isPaperAccountNumber } from "../lib/rules/gates";
describe("V3 P0-1 paper-account prefix (R-01b)", () => {
  it('"PA3HT12IL" passes; "3HT12IL" halts', () => {
    expect(isPaperAccountNumber("PA3HT12IL")).toBe(true);
    expect(isPaperAccountNumber("3HT12IL")).toBe(false);
    expect(isPaperAccountNumber(null)).toBe(false);
  });
});

import { sectorBlocks, sectorExposure } from "../lib/rules/gates";
import { ConfigSchema as CfgV3, defaultConfig as defV3 } from "../lib/config/schema";
describe("V3 P0-3 sector concentration (R-16)", () => {
  const eq = 100_000;
  it("3 tech positions → 4th tech rejected", () => {
    const pos = [1, 2, 3].map(() => ({ sector: "Technology", value: 4000 }));
    expect(sectorBlocks(pos, { sector: "Technology", value: 4000 }, eq, 3, 30)).toMatch(/4 positions/);
    expect(sectorBlocks(pos, { sector: "Health Care", value: 4000 }, eq, 3, 30)).toBeNull();
  });
  it("28% tech + 4% order → rejected", () => {
    expect(sectorBlocks([{ sector: "Technology", value: 28_000 }], { sector: "Technology", value: 4000 }, eq, 3, 30)).toMatch(/32\.0%/);
  });
  it("unknown sector counts as its own sector; config ranges 1–10 and 10–60, defaults 3 / 30", () => {
    expect(sectorExposure([{ sector: null, value: 5000 }, { sector: "", value: 5000 }], eq)[0]).toMatchObject({ sector: "Unknown", count: 2 });
    const d = defV3("2026-12-23");
    expect([d.max_positions_per_sector, d.max_sector_pct]).toEqual([3, 30]);
    expect(CfgV3.safeParse({ ...d, max_sector_pct: 70 }).success).toBe(false);
    expect(CfgV3.safeParse({ ...d, max_positions_per_sector: 0 }).success).toBe(false);
    const { max_positions_per_sector: _a, max_sector_pct: _b, ...old } = d; void _a; void _b;
    expect(CfgV3.parse(old).max_sector_pct).toBe(30); // older stored versions still parse
  });
});

import { trailStop } from "../lib/rules/gates";
describe("V3 P0-5 trailing stop (R-X3b)", () => {
  const base = { entry: 100, stopPct: 3, ratchetDone: true };
  it("entry 100, stop distance 3%: peak 104.5 → 101.5; peak 106 → 103", () => {
    expect(trailStop({ ...base, peak: 104.5, currentStop: 100 })).toBe(101.5);
    expect(trailStop({ ...base, peak: 106, currentStop: 101.5 })).toBe(103);
  });
  it("price falls → stop never moves down; not before 1.5 × distance; not before the breakeven ratchet", () => {
    expect(trailStop({ ...base, peak: 106, currentStop: 103 })).toBeNull();
    expect(trailStop({ ...base, peak: 105, currentStop: 103 })).toBeNull();
    expect(trailStop({ ...base, peak: 104.4, currentStop: 100 })).toBeNull();
    expect(trailStop({ ...base, ratchetDone: false, peak: 110, currentStop: 97 })).toBeNull();
  });
});
