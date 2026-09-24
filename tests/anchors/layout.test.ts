/** cluster 배치(스펙 §3). 극점은 단위원 위에 order 순으로, 12시부터 시계방향 등간격으로 놓는다. 논문 = Σ softmax(sims/τ)·극점. 잔여는 같은 방향, 반지름 1.15. */
import { describe, it, expect } from "vitest";
import { anchorPoleLayout, type XY } from "@/anchors/layout";
import type { AssignOutput, AnchorStat, PaperAssignment } from "@/anchors/assign";

function outOf(ids: string[], papers: Record<string, { sims: number[]; residual: boolean }>, noMaterial: string[] = []): AssignOutput {
  const anchors: AnchorStat[] = ids.map((id, i) => ({ id, name: id, slug: id, kind: "task", position: i, hue: "", count: 0, ambiguous: 0, noMaterial: noMaterial.includes(id) }));
  const byPaper = new Map<string, PaperAssignment>(Object.entries(papers).map(([pid, p]) => [pid, { anchorId: null, top: null, second: null, margin: 0, ...p }]));
  return { anchors, byPaper, overlaps: [], residualIds: [] };
}
const near = (p: XY | undefined, x: number, y: number) => { expect(p!.x).toBeCloseTo(x, 4); expect(p!.y).toBeCloseTo(y, 4); };

describe("anchorPoleLayout", () => {
  it("극점 — order 순 12시부터 시계방향 등간격(order가 position과 달라도 order를 따른다)", () => {
    const { poles } = anchorPoleLayout(outOf(["a", "b", "c"], {}), ["b", "a", "c"]);
    near(poles.get("b"), 0, -1);
    near(poles.get("a"), 0.8660, 0.5);
    near(poles.get("c"), -0.8660, 0.5);
  });

  it("논문 = Σ softmax(sims/0.15)·극점 — 극 둘 사이, 차 0.3이면 y = −tanh(1)", () => {
    const { papers } = anchorPoleLayout(outOf(["a", "b"], {
      even: { sims: [0.5, 0.5], residual: false }, lean: { sims: [0.6, 0.3], residual: false },
    }), ["a", "b"]);
    near(papers.get("even"), 0, 0);
    near(papers.get("lean"), 0, -Math.tanh(1));
  });

  it("잔여 — 같은 방향·반지름 1.15 · 합이 0이면 1순위 극 방향", () => {
    const { papers } = anchorPoleLayout(outOf(["a", "b"], {
      r1: { sims: [0.1, 0.05], residual: true }, r0: { sims: [0.1, 0.1], residual: true },
    }), ["a", "b"]);
    near(papers.get("r1"), 0, -1.15);
    near(papers.get("r0"), 0, -1.15);
  });

  it("재료 없는 앵커는 극점은 있되 softmax에서 빠진다", () => {
    const { poles, papers } = anchorPoleLayout(outOf(["a", "z"], { p: { sims: [0.3, 0], residual: false } }, ["z"]), ["a", "z"]);
    expect(poles.has("z")).toBe(true);
    near(papers.get("p"), 0, -1);
  });

  it("앵커 0 · 전부 재료 없음 → 빈 Map 둘(화면은 PCA 배치로 폴백)", () => {
    for (const out of [outOf([], { p: { sims: [], residual: true } }), outOf(["z"], { p: { sims: [0], residual: true } }, ["z"])]) {
      const r = anchorPoleLayout(out, out.anchors.map((a) => a.id));
      expect(r.poles.size + r.papers.size).toBe(0);
    }
  });
});
