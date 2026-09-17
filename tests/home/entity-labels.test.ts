/**
 * SECTION_LABEL_BY_KIND(저자 사이클 §9 ④) — 절 화면 라벨이 kind별 표가 됐다. 기존 3종은 한 벌을 공유하고
 * 문구는 이관 전 SECTION_LABEL 그대로("정의"/"내 서재에서"), author만 갈린다. Record<EntityKind>라 새 kind가
 * 오면 정의 지점이 tsc에서 깨진다(체크리스트 tsc 9자리 중 하나) — 여기는 그 값의 런타임 짝이다.
 */
import { describe, it, expect } from "vitest";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
import { ENTITY_KINDS } from "@/classify/entity-kind-tables";
import { SECTION_KEYS } from "@/db/schema";

describe("SECTION_LABEL_BY_KIND", () => {
  it("기존 3종은 한 벌을 공유하고 문구가 이관 전 그대로다('정의'/'내 서재에서')", () => {
    for (const k of ["method", "task", "benchmark"] as const) {
      expect(SECTION_LABEL_BY_KIND[k]).toEqual({ definition: "정의", usage: "내 서재에서" });
    }
    expect(SECTION_LABEL_BY_KIND.method).toBe(SECTION_LABEL_BY_KIND.benchmark); // 같은 객체 — 두 벌이 아니다
  });

  it("author만 갈린다 — '누구인가' / '서재에서의 궤적'", () => {
    expect(SECTION_LABEL_BY_KIND.author).toEqual({ definition: "누구인가", usage: "서재에서의 궤적" });
  });

  it("institution도 갈린다 — '어떤 곳인가' / '서재에서의 궤적'(화면용 짧은 형. 프롬프트용 긴 형과 별개 객체 — D15)", () => {
    expect(SECTION_LABEL_BY_KIND.institution).toEqual({ definition: "어떤 곳인가", usage: "서재에서의 궤적" });
    expect(SECTION_LABEL_BY_KIND.institution).not.toBe(SECTION_LABEL_BY_KIND.author);
  });

  it("전 kind × 전 절에 빈 라벨이 없다", () => {
    for (const k of ENTITY_KINDS) for (const s of SECTION_KEYS) expect(SECTION_LABEL_BY_KIND[k][s].trim()).not.toBe("");
  });
});
