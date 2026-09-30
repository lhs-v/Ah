/**
 * 승격 미리보기(앵커 공간 /anchors 1부) — previewPromotion은 순수 함수다. 현재 앵커 입력 + 후보(position = 끝)로
 * assignAnchors를 한 번 더 돌려 "소속 K편 · 잔여 N → M · 겹침"을 센다. 3차원 목 서재(assign.test.ts와 같은 LIB — μ = [0.4, 0.45, 0.25]).
 */
import { describe, it, expect } from "vitest";
import { assignAnchors, type AnchorInput } from "@/anchors/assign";
import { previewPromotion } from "@/anchors/preview";
import { ANCHOR_MAX, OVERLAP_WARN } from "@/anchors/vocab";

const anchor = (id: string, position: number, linkedPaperIds: string[], defVector: number[] | null = null): AnchorInput =>
  ({ id, kind: "task", entityId: `e-${id}`, name: id.toUpperCase(), slug: id, position, linkedPaperIds, defVector });
const LIB = new Map<string, number[]>([["pA", [1, 0, 0]], ["pB", [0, 1, 0]], ["pC", [0, 0, 1]], ["pD", [0.6, 0.8, 0]]]);
/** 로더 뷰에서 미리보기가 읽는 두 칸만 — residualCount는 같은 입력의 assign 결과다. */
const viewOf = (inputs: AnchorInput[]) => ({ inputs, residualCount: assignAnchors({ anchors: inputs, paperVectors: LIB }).residualIds.length });

describe("previewPromotion", () => {
  it("후보 추가 — 후보 소속 편수 · 잔여 N → M(감소) · 겹침 sim(경고 아님) · full false", () => {
    const view = viewOf([anchor("x", 0, ["pA"])]);
    expect(view.residualCount).toBe(3); // pB·pC·pD
    const p = previewPromotion(view, anchor("cand", 99, ["pC"]), LIB);
    expect(p).toMatchObject({ candidateCount: 1, residualBefore: 3, residualAfter: 2, full: false, noMaterial: false });
    expect(p.overlaps).toHaveLength(1);
    expect(p.overlaps[0]).toMatchObject({ withId: "x", withName: "X", warn: false });
    expect(p.overlaps[0].sim).toBeLessThan(0);
  });

  it("겹침 — 같은 링크의 후보는 sim ≈ 1 · warn(OVERLAP_WARN 이상) · 동률은 앞 앵커가 이겨 후보 0편 · sim 내림차순", () => {
    const view = viewOf([anchor("x", 0, ["pA"]), anchor("y", 1, ["pB"])]);
    const p = previewPromotion(view, anchor("cand", 0, ["pA"]), LIB);
    expect(p.candidateCount).toBe(0);
    expect(p.residualAfter).toBe(p.residualBefore);
    expect(p.overlaps.map((o) => o.withId)).toEqual(["x", "y"]);
    expect(p.overlaps[0].sim).toBeCloseTo(1);
    expect(p.overlaps[0].sim).toBeGreaterThanOrEqual(OVERLAP_WARN);
    expect(p.overlaps.map((o) => o.warn)).toEqual([true, false]);
  });

  it("후보는 끝 자리로 선다 — 입력 position을 무시한다(기존 앵커의 순서·소속이 흔들리지 않게)", () => {
    const view = viewOf([anchor("x", 0, ["pA"])]);
    // 후보가 position 0이면 동률에서 x를 이겨 pA를 가져간다 — 끝 자리면 x가 지킨다.
    expect(previewPromotion(view, anchor("cand", -1, ["pA"]), LIB).candidateCount).toBe(0);
  });

  it(`앵커 ${ANCHOR_MAX}개면 full — 숫자는 그대로 센다`, () => {
    const six = Array.from({ length: ANCHOR_MAX }, (_, i) => anchor(`a${i}`, i, i === 0 ? ["pA"] : []));
    const p = previewPromotion(viewOf(six), anchor("cand", 0, ["pC"]), LIB);
    expect(p.full).toBe(true);
    expect(p.candidateCount).toBe(1);
  });

  it("재료 없는 후보(링크 0 · 정의 없음) — candidateCount 0 · noMaterial · 잔여 그대로 · 겹침 없음", () => {
    const view = viewOf([anchor("x", 0, ["pA"])]);
    const p = previewPromotion(view, anchor("cand", 0, [], null), LIB);
    expect(p).toEqual({ candidateCount: 0, residualBefore: 3, residualAfter: 3, overlaps: [], full: false, noMaterial: true });
  });

  it("재료 없는 기존 앵커와는 겹침을 재지 않는다 · 정의 벡터만 있는 후보도 재료다", () => {
    const view = viewOf([anchor("x", 0, ["pA"]), anchor("gone", 1, [])]);
    const p = previewPromotion(view, anchor("cand", 0, [], [0, 0, 1]), LIB);
    expect(p.noMaterial).toBe(false);
    expect(p.overlaps.map((o) => o.withId)).toEqual(["x"]);
  });
});
