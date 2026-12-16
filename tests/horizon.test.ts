import { describe, expect, it } from "vitest";
import { horizonFor, sellByForHorizon } from "@/lib/rules/horizon";
import { DEC_2026 } from "@/lib/golden";

describe("V3 P0-4 catalyst horizon (R-X9)", () => {
  it("analyst upgrade entered 10:05 ET → exit 15:45 ET the same day", () => {
    const h = horizonFor("analyst_upgrade", null);
    expect(h.horizon).toBe("INTRADAY");
    expect(sellByForHorizon(DEC_2026, "2026-12-17", h.horizon, 3, "2026-12-23").at.toISOString()).toBe("2026-12-17T20:45:00.000Z");
  });
  it("earnings beat → day-3 rule", () => {
    const h = horizonFor("earnings_beat", null);
    expect(h.horizon).toBe("MULTI_DAY");
    const sb = sellByForHorizon(DEC_2026, "2026-12-17", h.horizon, 3, "2026-12-23");
    expect([sb.date, sb.at.toISOString()]).toEqual(["2026-12-21", "2026-12-21T20:45:00.000Z"]);
  });
  it("data beats the default when n ≥ 15; n < 15 keeps the default; a half-day uses its early close", () => {
    expect(horizonFor("analyst_upgrade", { type: "analyst_upgrade", n: 213, median1d: -0.0015, median2d: 0.0001, median3d: 0.0005 }).horizon).toBe("MULTI_DAY");
    expect(horizonFor("buyback", { type: "buyback", n: 20, median1d: 0.02, median2d: 0.01, median3d: 0.0 }).horizon).toBe("INTRADAY");
    expect(horizonFor("earnings_beat", { type: "earnings_beat", n: 4, median1d: 0.02, median2d: 0.01, median3d: 0.0 }).horizon).toBe("MULTI_DAY");
    expect(sellByForHorizon(DEC_2026, "2026-12-24", "INTRADAY", 3, "2026-12-31").at.toISOString()).toBe("2026-12-24T17:45:00.000Z");
  });
});
