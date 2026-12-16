import { describe, it, expect } from "vitest";
import { boundedDelta, deterministicDebateFallback, DebateSchema } from "../lib/ai/debate";
import { computeAuditHash, GENESIS_HASH } from "../lib/audit/ledger";

describe("adversarial debate bounds", () => {
  it("clamps any delta to [-8, +8] and rounds", () => {
    expect(boundedDelta(25)).toBe(8);
    expect(boundedDelta(-40)).toBe(-8);
    expect(boundedDelta(3.4)).toBe(3);
    expect(boundedDelta(Number.NaN)).toBe(0);
  });
  it("deterministic fallback is schema-valid and within bounds", () => {
    for (const baseScore of [55, 65, 80]) for (const move of [0, 4, 9]) {
      const d = deterministicDebateFallback({ ticker: "ACME", headline: "Acme beats estimates", eventType: "earnings_beat", baseScore, priceChangePct: move, sourceTrust: 0.7 });
      expect(DebateSchema.safeParse(d).success).toBe(true);
      expect(Math.abs(d.synthesis.confidenceDelta)).toBeLessThanOrEqual(8);
    }
  });
});

describe("audit hash chain", () => {
  const base = { seq: 1, prevHash: GENESIS_HASH, actor: "execution", eventType: "order_submitted", entityType: "trade", entityId: "P-T001", summary: "BUY 10 ACME", payload: { qty: 10 } };
  it("is deterministic", () => {
    expect(computeAuditHash(base)).toBe(computeAuditHash({ ...base }));
    expect(computeAuditHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("changes when any field or the previous hash changes", () => {
    const h = computeAuditHash(base);
    expect(computeAuditHash({ ...base, payload: { qty: 11 } })).not.toBe(h);
    expect(computeAuditHash({ ...base, prevHash: "1".repeat(64) })).not.toBe(h);
    expect(computeAuditHash({ ...base, summary: "BUY 10 ACME " })).not.toBe(h);
  });
});

import { isFallbackError, MODEL_ID } from "../lib/ai/client";
describe("AI client fallback", () => {
  it("defaults to a stable flash model", () => {
    if (!process.env.GEMINI_MODEL) expect(MODEL_ID).toBe("gemini-2.5-flash");
  });
  it("falls back only on 404 / 429 / 503-style errors", () => {
    expect(isFallbackError('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}')).toBe(true);
    expect(isFallbackError("models/gemini-9-flash is not found for API version v1beta (404)")).toBe(true);
    expect(isFallbackError('{"code":503,"message":"The model is overloaded"}')).toBe(true);
    expect(isFallbackError("Invalid JSON payload: expected string")).toBe(false);
    expect(isFallbackError("API key not valid (400)")).toBe(false);
  });
});

import { canonicalJson } from "../lib/audit/ledger";
describe("audit hash survives jsonb key reordering", () => {
  it("canonical JSON ignores key order at every depth", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: 2 } })).toBe(canonicalJson({ a: { c: 2, d: [1, { y: 2, z: 1 }] }, b: 1 }));
  });
  it("hash of a payload equals the hash of the same payload read back with keys reordered (as jsonb does)", () => {
    const write = { seq: 3, prevHash: "a".repeat(64), actor: "execution", eventType: "order_submitted", entityType: "trade", entityId: "P-T003", summary: "BUY", payload: { qty: 64, limit: 138.42, book: "P", ticker: "NVDA" } };
    const readBack = { ...write, payload: { book: "P", qty: 64, limit: 138.42, ticker: "NVDA" } };
    expect(computeAuditHash(readBack)).toBe(computeAuditHash(write));
  });
});
