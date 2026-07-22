// 용어 단일 원천(G-3) — 키 전수 en/ko 비어있지 않음 + 헬퍼 계약.
import { describe, expect, it } from "vitest";
import { TERM, t, tFull } from "@/app/terms";

describe("TERM", () => {
  it("모든 키의 en/ko가 비어 있지 않다", () => {
    for (const [key, v] of Object.entries(TERM)) {
      expect(v.en.trim().length, `${key}.en`).toBeGreaterThan(0);
      expect(v.ko.trim().length, `${key}.ko`).toBeGreaterThan(0);
    }
  });
});

describe("t / tFull", () => {
  it("t는 영어 Base, tFull은 'En(한글)' 형태", () => {
    expect(t("library")).toBe("Library");
    expect(t("gaps")).toBe("Citation Gaps");
    expect(tFull("library")).toBe("Library(서재)");
    expect(tFull("citationReview")).toBe("Citation Review(인용 확인)");
  });
});
