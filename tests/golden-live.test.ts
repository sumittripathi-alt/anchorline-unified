import { describe, it, expect } from "vitest";
import { runGolden } from "../lib/golden";
describe("golden self-test (same set /selftest runs live)", () => {
  it("every golden check passes", () => {
    const r = runGolden();
    const bad = r.filter((x) => !x.pass);
    expect(bad.map((b) => b.id)).toEqual([]);
    expect(r.length).toBeGreaterThanOrEqual(41);
  });
});
