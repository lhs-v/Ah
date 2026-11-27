/**
 * 소개 글의 한 자리(2026-11-27 — 사용자 "당연하지만 파편화하지는 않게"): 지도 저자·기관 카드의 소개 첫 문단 평문은 introLeadOf 한 함수.
 * 저자·기관 페이지는 원문(출처 링크가 산다)을 그대로 보인다 — 같은 절을 읽는다(app/entity-leads.tsx). 시안 토글(?intro=)은 C로 정해 걷었다.
 */
import { describe, it, expect } from "vitest";

// 파편화 금지(사용자 2026-11-27 "당연하지만 파편화하지는 않게") — 소개 글은 지도 카드와 저자 페이지가 같은 함수로 만든다(정의·usage 절 첫 문단 평문).
describe("introLeadOf — 소개 글의 한 자리", () => {
  it("절 첫 문단을 평문으로(링크 대괄호를 뗀다) · 절이 없으면 null", async () => {
    const { introLeadOf } = await import("@/graph/entity-card");
    const at = new Date("2026-11-27T00:00:00Z");
    const sections = {
      definition: { text: "Ion Stoica는 EECS 교수다. ([소속 페이지](https://example.edu))\n\n둘째 문단.", actor: "llm" as const, lockedAt: null, updatedAt: at },
      usage: { text: "2024년에는 서재 논문에 참여했다.", actor: "llm" as const, lockedAt: null, updatedAt: at },
    };
    expect(introLeadOf(sections)).toBe("Ion Stoica는 EECS 교수다. (소속 페이지)");
    expect(introLeadOf(sections, "usage")).toBe("2024년에는 서재 논문에 참여했다.");
    expect(introLeadOf({})).toBeNull();
  });
});
