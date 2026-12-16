import { describe, expect, it } from "vitest";
import { classifyAiFailure } from "@/lib/ai/client";
import { EmailParseSchema } from "@/lib/ai/prompts";

describe("P1-3 AI failure reasons", () => {
  it("classifies the four reasons", () => {
    expect(classifyAiFailure('[{"code":"invalid_type","path":["signer_name"]}]')).toBe("schema_invalid");
    expect(classifyAiFailure("not JSON", "schema")).toBe("schema_invalid");
    expect(classifyAiFailure("The operation was aborted due to timeout")).toBe("timeout");
    expect(classifyAiFailure('{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota)."}}')).toBe("quota");
    expect(classifyAiFailure('{"error":{"code":503,"message":"This model is currently experiencing high demand."}}')).toBe("quota");
    expect(classifyAiFailure('{"error":{"code":400,"message":"Function call is missing a thought_signature"}}')).toBe("other");
  });
  it("top cause fixed: an email answer that omits optional fields still parses", () => {
    const r = EmailParseSchema.safeParse({ kind: "condition_change", changes: [{ param: "position_limit_pct", op: "set", value: 5, quote: "max 5%" }], confidence: 0.9 });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.signer_name).toBeNull();
      expect(r.data.changes[0].effective_from).toBeNull();
      expect(r.data.questions).toEqual([]);
      expect(r.data.is_vague).toBe(false);
    }
  });
  it("still rejects a genuinely invalid answer", () => {
    expect(EmailParseSchema.safeParse({ kind: "make_money", confidence: 2 }).success).toBe(false);
  });
});
