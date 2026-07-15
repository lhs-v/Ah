import { describe, it, expect } from "vitest";
import { convexHull } from "@/graph/view3";

// (구 cohortSet 테스트는 동시대 면제 제거(사용자 07-15)로 함수와 함께 삭제.)

describe("convexHull — 버블 외곽", () => {
  it("점 3개 이상의 볼록 외곽을 반환한다(내부점 제외)", () => {
    const pts = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 1, y: 1 }];
    const hull = convexHull(pts);
    expect(hull.length).toBe(4); // 내부점(1,1) 제외
  });
  it("점 2개 이하는 그대로 반환한다", () => {
    expect(convexHull([{ x: 0, y: 0 }]).length).toBe(1);
  });
  it("공선 점들은 제거된다(3점 일직선 → 양 끝 2점)", () => {
    const hull = convexHull([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]);
    expect(hull.length).toBe(2); // 중간점 제거 — <= 0 조건 문서화
  });
});

import { lineageChain } from "@/graph/view3";

describe("lineageChain — 다홉 조상/후손", () => {
  // A(2018) → B(2015) → C(2013). 방향 있는 cites만.
  const links = [
    { source: "A", target: "B", type: "cites", directed: true },
    { source: "B", target: "C", type: "cites", directed: true },
    { source: "X", target: "A", type: "semantic", directed: false },
  ];
  it("조상 방향(target 따라감)으로 홉별 레벨을 반환한다", () => {
    const levels = lineageChain("A", links as any, "ancestors", 5);
    expect(levels[0]).toEqual(["B"]);
    expect(levels[1]).toEqual(["C"]);
  });
  it("후손 방향(source 따라감)으로 거슬러 올라간다", () => {
    const levels = lineageChain("C", links as any, "descendants", 5);
    expect(levels[0]).toEqual(["B"]);
    expect(levels[1]).toEqual(["A"]);
  });
  it("cites 외 엣지·무방향은 따르지 않는다", () => {
    expect(lineageChain("A", links as any, "descendants", 5)).toEqual([]);
  });
});

import { fireLinkKind } from "@/graph/view3";

describe("fireLinkKind — 흐름 대시 링크 분류(방향 함정)", () => {
  // cites 링크는 항상 source=신(인용자)→target=구(피인용). anc/desc는 self 미포함.
  const fire = { anc: new Set(["B", "C"]), desc: new Set(["Y", "Z"]), self: "A" };
  it("조상 링크: 구(target)가 조상, 신(source)이 self거나 더 가까운 조상", () => {
    expect(fireLinkKind("A", "B", fire.anc, fire.desc, fire.self)).toBe("anc"); // self→조상
    expect(fireLinkKind("B", "C", fire.anc, fire.desc, fire.self)).toBe("anc"); // 조상→더깊은조상
  });
  it("후손 링크: 신(source)이 후손, 구(target)가 self거나 더 가까운 후손", () => {
    expect(fireLinkKind("Y", "A", fire.anc, fire.desc, fire.self)).toBe("desc"); // 후손→self
    expect(fireLinkKind("Z", "Y", fire.anc, fire.desc, fire.self)).toBe("desc"); // 더깊은후손→후손
  });
  it("한쪽 끝만 점화 집합에 있는 링크는 null (대롱대롱 방지)", () => {
    expect(fireLinkKind("A", "Q", fire.anc, fire.desc, fire.self)).toBeNull();
    expect(fireLinkKind("Q", "B", fire.anc, fire.desc, fire.self)).toBeNull();
  });
  it("점화와 무관한 링크는 null", () => {
    expect(fireLinkKind("P", "Q", fire.anc, fire.desc, fire.self)).toBeNull();
  });
});

import { laneHue, LANE_HUE } from "@/graph/view3";
import { LANES } from "@/graph/lanes";

describe("laneHue — 분야 색상", () => {
  it("모든 레인에 색이 정의돼 있다", () => {
    for (const lane of LANES) expect(laneHue(lane)).toMatch(/^#[0-9a-fA-F]{6}$/);
  });
  it("서로 다른 레인은 서로 다른 색", () => {
    expect(laneHue("NLP·LLM")).not.toBe(laneHue("Vision"));
  });
  it("미지의 레인은 기타 색으로 폴백한다", () => {
    expect(laneHue("존재하지않는레인")).toBe(LANE_HUE["기타"]);
  });
});

import { tickLevels } from "@/graph/view3";

describe("tickLevels — 눈금 3층 (§5)", () => {
  it("줌아웃=5년만, 기본=연, 확대=분기", () => {
    expect(tickLevels(0.3)).toMatchObject({ five: true, yearly: false, quarterly: false });
    expect(tickLevels(1.0)).toMatchObject({ five: true, yearly: true, quarterly: false });
    expect(tickLevels(3.0)).toMatchObject({ five: true, yearly: true, quarterly: true });
  });
});
