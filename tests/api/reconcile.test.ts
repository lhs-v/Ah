import { describe, it, expect } from "vitest";
import { parseReconcileDecision } from "@/app/api/reconcile/validate";

describe("parseReconcileDecision", () => {
  it("정상 바디", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", approve: true }))
      .toEqual({ citingId: "a", citedId: "b", approve: true });
  });
  it("누락·비불리언·자기참조 거부", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b" })).toBeNull();
    expect(parseReconcileDecision({ citingId: "a", citedId: "a", approve: true })).toBeNull();
    expect(parseReconcileDecision(null)).toBeNull();
  });
});
