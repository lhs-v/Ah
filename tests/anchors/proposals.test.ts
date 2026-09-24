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
});
