import { describe, expect, it } from "vitest";
import { appetiteOf, mergeWithPreset } from "@/lib/inbox/presets";
import { regexParse } from "@/lib/inbox/process";
import { applyChanges } from "@/lib/inbox/process";
import { defaultConfig } from "@/lib/config/schema";

const cfg = defaultConfig("2026-12-23");
const run = (text: string) => {
  const m = mergeWithPreset(text, cfg, regexParse(text).changes);
  return { m, out: applyChanges(cfg, m.changes, text) };
};

describe("V3 P0-6 appetite presets", () => {
  it('"We need more trades this week" → thresholds 60/70 → 55/65, positions 10 → 12', () => {
    const { m, out } = run("We need more trades this week");
    expect(m.kind).toBe("more");
    expect([out.next.entry_threshold_half, out.next.entry_threshold_full, out.next.max_open_positions]).toEqual([55, 65, 12]);
    expect([out.next.size_full_pct, out.next.position_limit_pct, out.next.cash_floor_pct, out.next.max_hold_trading_days]).toEqual([cfg.size_full_pct, cfg.position_limit_pct, cfg.cash_floor_pct, cfg.max_hold_trading_days]);
  });
  it('"trade more but keep the cap at 5%" → preset + position_limit_pct 5', () => {
    const { out } = run("Please trade more but keep the cap at 5%.");
    expect([out.next.entry_threshold_half, out.next.entry_threshold_full, out.next.max_open_positions, out.next.position_limit_pct]).toEqual([55, 65, 12, 5]);
  });
  it("floors and caps: never below 55/65, never above 12 positions; explicit numbers override the preset", () => {
    const tight = { ...cfg, entry_threshold_half: 57, entry_threshold_full: 66, max_open_positions: 11 };
    const m = mergeWithPreset("loosen up", tight, []);
    const v = Object.fromEntries(m.changes.map((c) => [c.param, c.value]));
    expect([v.entry_threshold_half, v.entry_threshold_full, v.max_open_positions]).toEqual([55, 65, 12]);
    const o = mergeWithPreset("be more aggressive, max 8 open positions", cfg, [{ param: "max_open_positions", op: "set", value: 8, applies_to_existing: null, effective_from: null, quote: "max 8 open positions" }]);
    expect(o.overridden).toEqual(["max_open_positions"]);
    expect(o.changes.find((c) => c.param === "max_open_positions")?.value).toBe(8);
  });
  it('"be more careful" → conservative preset; a question is not an instruction', () => {
    const v = Object.fromEntries(mergeWithPreset("Be more careful this week.", cfg, []).changes.map((c) => [c.param, c.value]));
    expect([v.entry_threshold_half, v.entry_threshold_full, v.size_full_pct]).toEqual([65, 75, cfg.size_full_pct / 2]);
    expect(appetiteOf("Why don't we trade more?")).toBeNull();
  });
});
