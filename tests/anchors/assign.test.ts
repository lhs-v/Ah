/**
 * 앵커 소속 계산(스펙 §2·§4)을 검사한다.
 * - 중심 공식(가중 평균 − μ, R8)과 centered cosine
 * - 문턱·margin·잔여
 * - top/second = 앵커 인덱스(R24 — 유사도는 sims[top])
 * - 부산물: 편수·애매·겹침
 * - 앵커 0·1·6개, 재료 없는 앵커(R4), 정의 벡터 유무
 * 2~3차원 목을 쓴다. assign은 차원을 강제하지 않는다(실DB는 1024차원).
 */
import { describe, it, expect } from "vitest";
import { assignAnchors, anchorCentroid, centeredCosine, type AnchorInput } from "@/anchors/assign";
import { ANCHOR_HUES } from "@/anchors/palette";

const anchor = (id: string, position: number, linkedPaperIds: string[], defVector: number[] | null = null): AnchorInput =>
  ({ id, kind: "task", entityId: `e-${id}`, name: id.toUpperCase(), slug: id, position, linkedPaperIds, defVector });

// 3차원 목 서재 — μ = [0.4, 0.45, 0.25]. pD는 A·B 사이.
const LIB = new Map<string, number[]>([["pA", [1, 0, 0]], ["pB", [0, 1, 0]], ["pC", [0, 0, 1]], ["pD", [0.6, 0.8, 0]]]);

describe("centeredCosine / anchorCentroid", () => {
  it("centeredCosine = 이미 μ가 빠진 두 벡터의 코사인 · 영벡터·차원 불일치는 0", () => {
    expect(centeredCosine([1, 0], [2, 0])).toBeCloseTo(1);
    expect(centeredCosine([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(centeredCosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(centeredCosine([0, 0], [1, 0])).toBe(0);
    expect(centeredCosine([1, 0], [1, 0, 0])).toBe(0);
  });

  it("중심 = (Σ링크 + 3·def)/(n + 3) − μ(가중 평균, R8) · 벡터 없는 링크는 건너뜀 · 재료 0이면 null", () => {
    const vecs = new Map([["p1", [1, 0, 0]], ["p2", [0, 1, 0]]]);
    const mu = [0.2, 0.2, 0.2];
    const close = (got: number[] | null, want: number[]) => want.forEach((w, i) => expect(got![i]).toBeCloseTo(w));
    close(anchorCentroid(anchor("x", 0, ["p1", "p2"], [0, 0, 1]), vecs, mu), [0, 0, 0.4]); // (1,1,3)/5 − μ
    close(anchorCentroid(anchor("x", 0, ["p1", "p2"]), vecs, mu), [0.3, 0.3, -0.2]);
    close(anchorCentroid(anchor("x", 0, ["p1", "ghost"]), vecs, mu), [0.8, -0.2, -0.2]);
    close(anchorCentroid(anchor("x", 0, [], [0, 0, 1]), vecs, mu), [-0.2, -0.2, 0.8]);
    expect(anchorCentroid(anchor("x", 0, ["ghost"]), vecs, mu)).toBeNull();
    expect(anchorCentroid(anchor("x", 0, [], []), vecs, mu)).toBeNull(); // 빈 def는 없는 것
  });
});

describe("assignAnchors", () => {
  it("링크만 — position 순서 고정(R2)·top/second는 인덱스·유사도는 sims[top]·문턱 0.2·잔여·색·편수", () => {
    const out = assignAnchors({ anchors: [anchor("y", 1, ["pB"]), anchor("x", 0, ["pA"])], paperVectors: LIB });
    expect(out.anchors.map((a) => [a.id, a.hue, a.count, a.ambiguous, a.noMaterial]))
      .toEqual([["x", ANCHOR_HUES[0], 1, 0, false], ["y", ANCHOR_HUES[1], 2, 0, false]]);
    const a = out.byPaper.get("pA")!;
    expect(a).toMatchObject({ anchorId: "x", top: 0, second: 1, residual: false });
    expect(a.sims[a.top!]).toBeCloseTo(1);
    expect(a.sims[1]).toBeCloseTo(-0.7419, 4);
    const c = out.byPaper.get("pC")!; // 둘 다 음수 — 가까운 쪽(x, 인덱스 0)이 top이지만 문턱 미달
    expect(c).toMatchObject({ anchorId: null, residual: true, top: 0, second: 1 });
    expect(c.sims[c.top!]).toBeCloseTo(-0.2959, 4);
    expect(c.sims[c.second!]).toBeCloseTo(-0.3946, 4);
    const d = out.byPaper.get("pD")!;
    expect(d).toMatchObject({ anchorId: "y", top: 1, second: 0 });
    expect(d.sims[d.top!]).toBeCloseTo(0.5092, 4);
    expect(d.margin).toBeCloseTo(d.sims[d.top!] - d.sims[d.second!], 10); // margin = sims[top] − sims[second]
    expect(d.margin).toBeCloseTo(0.4425, 4);
    expect(out.residualIds).toEqual(["pC"]);
    expect(out.overlaps).toEqual([]); // x↔y −0.74
  });

  it("정의 프라이어(×3)가 링크 적은 앵커를 끌어당긴다 — pC는 y로, pD는 잔여로", () => {
    const out = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("y", 1, ["pB"], [0, 0.6, 0.8])], paperVectors: LIB });
    const c = out.byPaper.get("pC")!;
    expect(c).toMatchObject({ anchorId: "y", top: 1, second: 0 });
    expect(c.sims[c.top!]).toBeCloseTo(0.5488, 4);
    const d = out.byPaper.get("pD")!;
    expect(d).toMatchObject({ anchorId: null, residual: true, top: 0 });
    expect(d.sims[d.top!]).toBeCloseTo(0.0667, 4);
    expect(out.residualIds).toEqual(["pD"]);
  });

  it("애매(margin < 0.05)는 1순위 앵커의 애매 편수로 센다 — 2차원 목", () => {
    const lib2 = new Map([["p1", [1, 0]], ["p2", [0, 1]], ["p3", [-1, -1]], ["m", [0.62, 0.6]]]);
    const out = assignAnchors({ anchors: [anchor("x", 0, ["p1"]), anchor("y", 1, ["p2"])], paperVectors: lib2 });
    const m = out.byPaper.get("m")!;
    expect(m).toMatchObject({ anchorId: "x", top: 0, second: 1 });
    expect(m.margin).toBeCloseTo(0.0308, 3); // 0.5860 − 0.5552
    expect(out.anchors.map((a) => [a.count, a.ambiguous])).toEqual([[2, 1], [1, 0]]);
    expect(out.residualIds).toEqual(["p3"]); // 잔여 논문의 작은 margin(0.0074)은 애매로 세지 않는다
  });

  it("앵커 0 — 전부 잔여·sims []·부산물 빈 배열 / 앵커 1 — 2순위 없으면 second null·margin = sims[top](유한 — JSON에서 null이 되지 않게, R29)", () => {
    const none = assignAnchors({ anchors: [], paperVectors: LIB });
    expect(none.anchors).toEqual([]);
    expect(none.residualIds).toEqual(["pA", "pB", "pC", "pD"]);
    expect(none.byPaper.get("pA")).toEqual({ anchorId: null, top: null, second: null, sims: [], margin: 0, residual: true });
    const one = assignAnchors({ anchors: [anchor("x", 0, ["pA"])], paperVectors: LIB });
    const solo = one.byPaper.get("pA")!;
    expect(solo).toMatchObject({ anchorId: "x", top: 0, second: null, margin: solo.sims[0] });
    expect(Number.isFinite(solo.margin)).toBe(true);
    expect(JSON.parse(JSON.stringify(solo)).margin).toBe(solo.margin); // +Infinity였다면 null로 직렬화된다
    expect(one.residualIds).toEqual(["pB", "pC", "pD"]); // pD 0.0667 < 0.2
  });

  it("앵커 6 — sims 6열·색 6개가 position 순서", () => {
    const links = ["pA", "pB", "pC", "pD", "pA", "pB"];
    const out = assignAnchors({ anchors: links.map((p, i) => anchor(`a${i}`, i, [p])), paperVectors: LIB });
    expect(out.anchors.map((a) => a.hue)).toEqual([...ANCHOR_HUES]);
    for (const a of out.byPaper.values()) expect(a.sims).toHaveLength(6);
  });

  it("재료 없는 앵커(R4) — noMaterial·그 열은 0·argmax와 겹침에서 제외 / 같은 재료 두 앵커 → 겹침 경고 + 동률은 앞 position", () => {
    const out = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("z", 1, [])], paperVectors: LIB });
    expect(out.anchors[1]).toMatchObject({ id: "z", noMaterial: true, count: 0 });
    const c = out.byPaper.get("pC")!; // z 열 0이 x(−0.30)보다 크지만 argmax 대상이 아니다
    expect(c.sims[1]).toBe(0);
    expect(c).toMatchObject({ top: 0, second: null });
    expect(c.sims[c.top!]).toBeCloseTo(-0.2959, 4);
    expect(out.overlaps).toEqual([]);

    const twin = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("w", 1, ["pA"])], paperVectors: LIB });
    expect(twin.overlaps).toHaveLength(1);
    expect(twin.overlaps[0]).toMatchObject({ a: "x", b: "w" });
    expect(twin.overlaps[0].sim).toBeCloseTo(1);
    expect(twin.byPaper.get("pA")!).toMatchObject({ anchorId: "x", top: 0, second: 1, margin: 0 });
    expect(twin.anchors[0].ambiguous).toBe(1);
  });
});
