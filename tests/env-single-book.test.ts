import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { missingEnv, singleBookMode, REQUIRED_ENV } from "../lib/env";

const saved = { ...process.env };
beforeEach(() => { for (const k of REQUIRED_ENV) process.env[k] = "x"; });
afterEach(() => { process.env = { ...saved }; });

describe("Single-Book (PILOT only) mode", () => {
  it("is off when practice keys are set", () => {
    expect(singleBookMode()).toBe(false);
    expect(missingEnv()).toEqual([]);
  });
  it("turns on when both practice keys are blank and stops flagging practice-only settings", () => {
    process.env.ALPACA_PRACTICE_KEY_ID = ""; process.env.ALPACA_PRACTICE_SECRET_KEY = ""; process.env.PRACTICE_REPORT_TO = "";
    expect(singleBookMode()).toBe(true);
    expect(missingEnv()).toEqual([]);
  });
  it("still requires the pilot keys", () => {
    process.env.ALPACA_PRACTICE_KEY_ID = ""; process.env.ALPACA_PRACTICE_SECRET_KEY = "";
    process.env.ALPACA_PILOT_KEY_ID = "";
    expect(missingEnv()).toContain("ALPACA_PILOT_KEY_ID");
  });
  it("a half-set practice pair is a misconfiguration, not single-book mode", () => {
    process.env.ALPACA_PRACTICE_SECRET_KEY = "";
    expect(singleBookMode()).toBe(false);
    expect(missingEnv()).toContain("ALPACA_PRACTICE_SECRET_KEY");
  });
});

import { secretEnv } from "../lib/env";
describe("secretEnv", () => {
  it("removes line breaks and spaces pasted into keys", () => {
    process.env.__TEST_KEY = "  AQ.Ab8RN6\n_mKKt Fjsw \r\n";
    expect(secretEnv("__TEST_KEY")).toBe("AQ.Ab8RN6_mKKtFjsw");
    delete process.env.__TEST_KEY;
  });
});
