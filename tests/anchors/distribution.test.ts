/**
 * 앵커 분포(순수) — 엔티티 지도와 네 목록 레일이 쓰는 한 벌. 링크 논문 1순위 앵커 편수 / 앵커 있는 논문 수.
 * view는 byPaper·anchors만 읽으므로 그 둘만 채운 최소 픽스처를 쓴다.
 */
import { describe, it, expect } from "vitest";
import { anchorDistFields, anchorShareBy, dominantAnchorKey, entityAnchorShare, rowShare } from "@/anchors/distribution";
import type { AnchorsView, PaperAnchor } from "@/anchors/load";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";

const stat = (id: string, position: number) =>
  ({ id, name: id.toUpperCase(), slug: id, kind: "task" as const, position, hue: ANCHOR_HUES[position], count: 0, ambiguous: 0, noMaterial: false });
const pa = (anchorId: string | null): PaperAnchor =>
  ({ anchorId, name: null, slug: null, hue: RESIDUAL_ANCHOR.hue, sims: [], residual: anchorId == null, fit: null });
const view = (byPaper: Record<string, string | null>): AnchorsView =>
  ({ anchors: [stat("a", 0), stat("b", 1)], byPaper: new Map(Object.entries(byPaper).map(([k, v]) => [k, pa(v)])) }) as unknown as AnchorsView;

describe("entityAnchorShare · dominantAnchorKey", () => {
  it("반반 — share [0.5, 0.5] · 동률은 position 작은 쪽(a)", () => {
    const v = view({ p1: "a", p2: "b" });
    const r = entityAnchorShare(["p1", "p2"], v);
    expect(r).toEqual({ share: [0.5, 0.5], dominant: 0, anchored: 2, total: 2 });
    expect(dominantAnchorKey(r.share, v.anchors)).toBe("a");
  });

  it("분모는 앵커 있는 논문 — 잔여·벡터 없음(byPaper에 없음)은 빠진다 · 중복 id는 한 번", () => {
    const v = view({ p1: "b", p2: "b", p3: "a", p4: null });
    const r = entityAnchorShare(["p1", "p2", "p3", "p4", "p5", "p1"], v);
    expect(r).toEqual({ share: [1 / 3, 2 / 3], dominant: 1, anchored: 3, total: 5 });
    expect(dominantAnchorKey(r.share, v.anchors)).toBe("b");
  });

  it("전부 잔여 — share [] · dominant null · 키 residual", () => {
    const v = view({ p1: null });
    const r = entityAnchorShare(["p1", "p2"], v);
    expect(r).toEqual({ share: [], dominant: null, anchored: 0, total: 2 });
    expect(dominantAnchorKey(r.share, v.anchors)).toBe(RESIDUAL_ANCHOR.key);
    expect(dominantAnchorKey([0, 0], v.anchors)).toBe(RESIDUAL_ANCHOR.key);
  });

  it("anchorShareBy — 앵커 목록 밖 anchorId는 앵커 있는 논문으로 세지 않는다(엔티티 지도 규칙)", () => {
    const r = anchorShareBy(["p1", "p2"], ["a"], (p) => (p === "p1" ? "a" : "gone"));
    expect(r).toEqual({ share: [1], dominant: 0, anchored: 1, total: 2 });
  });

  it("anchorDistFields — paperIds distinct · lastYear = 연도 최대(null 건너뜀) · 주 앵커 키", () => {
    const v = view({ p1: "b", p2: "a", p3: "b" });
    expect(anchorDistFields(["p1", "p2", "p3", "p1"], [2021, null, 2024, 2019], v)).toEqual({
      paperIds: ["p1", "p2", "p3"], anchorShare: [1 / 3, 2 / 3], anchored: 3, dominantKey: "b", lastYear: 2024,
    });
    expect(anchorDistFields([], [], v)).toEqual({ paperIds: [], anchorShare: [], anchored: 0, dominantKey: RESIDUAL_ANCHOR.key, lastYear: null });
  });

  it("rowShare — /concepts 규칙(분모 = 링크 논문 전체): share × anchored / total, 나머지는 잔여", () => {
    const v = view({ p1: "b", p2: "b", p3: "a", p4: null });
    const r = entityAnchorShare(["p1", "p2", "p3", "p4"], v);
    expect(rowShare(r.share, r.anchored, r.total)).toEqual([0.25, 0.5]);
    expect(rowShare([0, 1], 1, 20)).toEqual([0, 0.05]); // 1/20편 — 9/10편(0.9)보다 낮게 선다
    expect(rowShare([], 0, 5)).toEqual([]);
    expect(rowShare([1], 1, 0)).toEqual([]);
  });
});
