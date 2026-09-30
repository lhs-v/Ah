/** 군집 모드 앵커 극점 조립(앵커 묶음 §3) — 스케일·순서·잔여 띠·폴백(앵커 0 · 전부 재료 없음). 배치 수학은 T2 layout 테스트 몫. */
import { describe, it, expect } from "vitest";
import type { AnchorsView } from "@/anchors/load";
import type { AnchorStat, PaperAssignment } from "@/anchors/assign";
import { RESIDUAL_RADIUS } from "@/anchors/vocab";
import { CLUSTER_R_MAX } from "@/graph/singularity";
import { anchorClusterPayload } from "@/graph/anchor-cluster";

const stat = (id: string, name: string, position: number, over: Partial<AnchorStat> = {}): AnchorStat =>
  ({ id, name, slug: name.toLowerCase(), kind: "task", position, hue: "#6f9dff", count: 1, ambiguous: 0, noMaterial: false, ...over });
/** R24: top·second = 앵커 인덱스(sims 위치) — 유사도 값은 sims[top]. */
const pa = (anchorId: string | null, top: number | null, second: number | null, sims: number[], residual: boolean): PaperAssignment =>
  ({ anchorId, top, second, sims, margin: top != null && second != null ? sims[top] - sims[second] : 0, residual });
/** R9: 로더 뷰는 assign(AssignOutput)을 그대로 싣는다 — 배치는 그것만 읽는다. */
function view(anchors: AnchorStat[], papers: [string, PaperAssignment][]): AnchorsView {
  const residualIds = papers.filter(([, p]) => p.residual).map(([id]) => id);
  return {
    anchors,
    byPaper: new Map(papers.map(([id, p]) => [id, { anchorId: p.anchorId, name: null, slug: null, hue: "#6b7280", sims: p.sims, residual: p.residual }])),
    overlaps: [], proposals: [], residualCount: residualIds.length, paperCount: papers.length,
    assign: { byPaper: new Map(papers), anchors, overlaps: [], residualIds },
    inputs: [], paperVectors: new Map(),
  };
}

describe("anchorClusterPayload", () => {
  it("앵커 0이면 null — 호출자는 현행 PCA", () => {
    expect(anchorClusterPayload(view([], [["p", pa(null, null, null, [], true)]]))).toBeNull();
  });

  it("앵커가 모두 재료 없음이면 null — 빈 pos로 모든 노드가 군집 좌표를 잃지 않게(M13)", () => {
    const out = anchorClusterPayload(view(
      [stat("a", "Gone", 0, { noMaterial: true }), stat("b", "Empty", 1, { noMaterial: true })],
      [["p1", pa(null, null, null, [0, 0], true)]],
    ));
    expect(out).toBeNull();
  });

  it("극점은 position 순·이름·색을 싣고, 반지름은 CLUSTER_R_MAX/RESIDUAL_RADIUS · 잔여는 PCA 외곽(CLUSTER_R_MAX)", () => {
    const out = anchorClusterPayload(view(
      [stat("a", "Reasoning", 0, { hue: "#6f9dff" }), stat("b", "Vision", 1, { hue: "#5ecb8a" })],
      [["p1", pa("a", 0, 1, [0.8, 0.1], false)], ["p2", pa(null, 0, 1, [0.1, 0.05], true)]],
    ))!;
    const k = CLUSTER_R_MAX / RESIDUAL_RADIUS;
    expect(out.poles.map((p) => [p.id, p.name, p.hue])).toEqual([["a", "Reasoning", "#6f9dff"], ["b", "Vision", "#5ecb8a"]]);
    for (const p of out.poles) expect(Math.hypot(p.x, p.y)).toBeCloseTo(k, 6);
    const p1 = out.pos.get("p1")!, p2 = out.pos.get("p2")!;
    expect(Math.hypot(p1.x, p1.y)).toBeLessThanOrEqual(k + 1e-9); // 극점들의 볼록 결합 — 원 안
    expect(Math.hypot(p2.x, p2.y)).toBeCloseTo(CLUSTER_R_MAX, 6);
  });
});
