/**
 * SECTION_LABEL_BY_KIND(저자 사이클 §9 ④) — 절 화면 라벨이 kind별 표가 됐다. 기존 3종은 한 벌을 공유하고
 * 문구는 개념 페이지 4절 위키(개념 층 §4)의 짧은 이름이며, author·institution만 갈린다. Record<EntityKind>라 새 kind가
 * 오면 정의 지점이 tsc에서 깨진다(체크리스트 tsc 9자리 중 하나) — 여기는 그 값의 런타임 짝이다.
 */
import { describe, it, expect } from "vitest";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
import { ENTITY_KINDS } from "@/classify/entity-kind-tables";
import { SECTION_KEYS } from "@/db/schema";

describe("SECTION_LABEL_BY_KIND", () => {
  it("기존 3종은 한 벌을 공유한다 — 개념 페이지 4절의 화면 라벨(개념 층 §4)", () => {
    for (const k of ["method", "task", "benchmark"] as const) {
      expect(SECTION_LABEL_BY_KIND[k]).toEqual({
        definition: "정의·핵심 아이디어", history: "역사와 변형", usage: "서재에서의 쓰임", related: "관련 개념과 차이",
      });
    }
    expect(SECTION_LABEL_BY_KIND.method).toBe(SECTION_LABEL_BY_KIND.benchmark); // 같은 객체 — 두 벌이 아니다
  });

  // usage "내 서재에서"(2026-11-27 — 사용자 "해당 저자에서는 내 서재에서가 어울리는 거 아닌가?" · 저자·기관 페이지 머리에 소개와 나란히 섰고, 2026-12-06 멈춤으로 머리에서 내려 지금은 관리 안 절 이름이다.
  //  옛 "서재 논문 요약"(11-18)은 "궤적" 금지어를 피한 이름이었다 — "내 서재에서"는 개념 페이지가 09-20까지 쓰던 이름(지금 "서재에서의 쓰임")이고 저자·기관엔 처음이다).
  it("author만 갈린다 — '누구인가' / '내 서재에서'(history·related는 프롬프트가 묻지 않아 빈 절로 남는다)", () => {
    expect(SECTION_LABEL_BY_KIND.author).toEqual({
      definition: "누구인가", history: "이력의 변화", usage: "내 서재에서", related: "가까운 연구자·그룹",
    });
  });

  it("institution도 갈린다 — '어떤 곳인가' / '내 서재에서'(2026-11-27 저자와 같은 말 · 화면용 짧은 형. 프롬프트용 긴 형과 별개 객체 — D15)", () => {
    expect(SECTION_LABEL_BY_KIND.institution).toEqual({
      definition: "어떤 곳인가", history: "연혁", usage: "내 서재에서", related: "가까운 기관",
    });
    expect(SECTION_LABEL_BY_KIND.institution).not.toBe(SECTION_LABEL_BY_KIND.author);
  });

  it("전 kind × 전 절에 빈 라벨이 없다", () => {
    for (const k of ENTITY_KINDS) for (const s of SECTION_KEYS) expect(SECTION_LABEL_BY_KIND[k][s].trim()).not.toBe("");
  });
});
