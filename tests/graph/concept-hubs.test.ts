/**
 * 개념 모드 허브 집계(개념 층 §2.3 — 1편 개념 노드 흐리게)의 순수 규칙.
 *
 * 서버가 개념 노드를 만들지 않는다(query2.ts:281 — 위키 동결로 08-04 제거)는 것이 이 파일의 전제다:
 * 개념 허브는 클라가 methodSlugs로 직접 배치하므로 paperCount도 클라 집계다. 그 집계가
 * graph3-client의 useMemo 안에만 있으면 계약 테스트가 루프의 **사본**을 검증하게 되므로
 * (area-legend.ts areaCountsFromNodes 도크와 같은 판단) 규칙만 여기로 뽑는다.
 */
import { describe, it, expect } from "vitest";
import { CONCEPT_HUB_MAX, conceptHubsFromNodes } from "@/graph/concept-hubs";

const node = (kind: string, mapStatus: string, methodSlugs: string[]) => ({ kind, mapStatus, methodSlugs });

describe("conceptHubsFromNodes", () => {
  it("보이는 논문(kind=paper ∧ mapStatus=active)만 세고 편수 내림 → slug 오름", () => {
    const hubs = conceptHubsFromNodes([
      node("paper", "active", ["attention", "dropout"]),
      node("paper", "active", ["attention"]),
      node("paper", "shelved", ["attention"]),   // 도크 대기 — 안 센다(§6.6 ①)
      node("stub", "active", ["attention"]),     // 논문 아님
      node("paper", "active", ["batchnorm"]),
    ]);
    expect(hubs).toEqual([
      { slug: "attention", paperCount: 2 },
      { slug: "batchnorm", paperCount: 1 },
      { slug: "dropout", paperCount: 1 },
    ]);
  });

  it("상위 12개까지만(CONCEPT_HUB_MAX — 구 top12 규칙 그대로)", () => {
    const hubs = conceptHubsFromNodes(
      Array.from({ length: 20 }, (_, i) => node("paper", "active", [`m${String(i).padStart(2, "0")}`])),
    );
    expect(hubs).toHaveLength(CONCEPT_HUB_MAX);
    expect(CONCEPT_HUB_MAX).toBe(12);
  });

  it("논문이 없으면 빈 배열", () => {
    expect(conceptHubsFromNodes([])).toEqual([]);
  });
});
