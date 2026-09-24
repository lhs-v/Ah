/** 승격 제안(A4) — 잔여 논문이 가장 많이 걸린 개념·태스크 상위 N(결정론, LLM 0). 이미 앵커인 것은 뺀다. 동률은 이름 순이다. */
import { describe, it, expect } from "vitest";
import { promotionProposals, type EntityLink } from "@/anchors/proposals";
import type { AnchorInput } from "@/anchors/assign";

const L = (paperId: string, kind: EntityLink["kind"], entityId: string, name: string): EntityLink => ({ paperId, kind, entityId, name, slug: name.toLowerCase() });
const LINKS: EntityLink[] = [
  L("p1", "task", "t1", "Beta"), L("p2", "task", "t1", "Beta"),
  L("p1", "method", "m1", "Alpha"), L("p2", "method", "m1", "Alpha"),
  L("p3", "method", "m2", "Gamma"), L("p3", "task", "t3", "Delta"),
  L("p9", "task", "t2", "Aardvark"), L("p9", "task", "t2", "Aardvark"), // 잔여 아님 → 0편
];
const anchorOf = (kind: AnchorInput["kind"], entityId: string): AnchorInput =>
  ({ id: `a-${entityId}`, kind, entityId, name: "", slug: "", position: 0, linkedPaperIds: [], defVector: null });

describe("promotionProposals", () => {
  it("잔여 편수 내림 → 이름 오름 · 기본 상한 3 · 잔여 밖 링크는 안 센다", () => {
    expect(promotionProposals(["p1", "p2", "p3"], LINKS, [])).toEqual([
      { kind: "method", entityId: "m1", name: "Alpha", slug: "alpha", residualCount: 2 },
      { kind: "task", entityId: "t1", name: "Beta", slug: "beta", residualCount: 2 },
      { kind: "task", entityId: "t3", name: "Delta", slug: "delta", residualCount: 1 },
    ]);
  });

  it("이미 앵커인 (kind, entityId)는 빠진다 — 같은 id라도 kind가 다르면 별개 · limit 인자", () => {
    const got = promotionProposals(["p1", "p2", "p3"], LINKS, [anchorOf("method", "m1"), anchorOf("method", "t1")], 2);
    expect(got.map((p) => p.entityId)).toEqual(["t1", "t3"]);
  });

  it("잔여 0 또는 링크 0 → 빈 배열", () => {
    expect(promotionProposals([], LINKS, [])).toEqual([]);
    expect(promotionProposals(["p1"], [], [])).toEqual([]);
  });

  describe("focus 입력(전체 편수·엔티티별 총 링크) — 범용 제외 + 태스크 우선", () => {
    const ALL = ["p1", "p2", "p3"];
    // 전체 10편 중: Alpha 2 · Beta 2 · Gamma 1 · Delta 1 → 모두 30% 미만
    const quiet = new Map([["method:m1", 2], ["task:t1", 2], ["method:m2", 1], ["task:t3", 1]]);

    it("태스크가 먼저 → 잔여 편수 내림 → 이름 오름", () => {
      expect(promotionProposals(ALL, LINKS, [], 4, { totalPapers: 10, linkedTotal: quiet }).map((p) => p.name))
        .toEqual(["Beta", "Delta", "Alpha", "Gamma"]);
    });

    it("전체의 30% 이상에 링크된 엔티티는 뺀다(경계 포함) · 29%는 남는다", () => {
      const generic = new Map([...quiet, ["method:m1", 3], ["task:t1", 29]]);
      expect(promotionProposals(ALL, LINKS, [], 4, { totalPapers: 10, linkedTotal: generic }).map((p) => p.name))
        .toEqual(["Delta", "Gamma"]); // Alpha 3/10 = 30% · Beta 29/10 → 둘 다 범용
      const edge = new Map([...quiet, ["method:m1", 29]]);
      expect(promotionProposals(ALL, LINKS, [], 4, { totalPapers: 100, linkedTotal: edge }).map((p) => p.name))
        .toEqual(["Beta", "Delta", "Alpha", "Gamma"]); // 29/100 < 30%
    });

    it("총 링크를 모르는 엔티티는 잔여 편수로 센다 · 전체 0편이면 제외하지 않는다", () => {
      expect(promotionProposals(ALL, LINKS, [], 4, { totalPapers: 5, linkedTotal: new Map() }).map((p) => p.name))
        .toEqual(["Delta", "Gamma"]); // 잔여 편수로 셈: Beta·Alpha 2/5 = 40% 제외 · Delta·Gamma 1/5 = 20% 남음
      expect(promotionProposals(ALL, LINKS, [], 4, { totalPapers: 0, linkedTotal: quiet }).map((p) => p.name))
        .toEqual(["Beta", "Delta", "Alpha", "Gamma"]);
    });
  });
});
