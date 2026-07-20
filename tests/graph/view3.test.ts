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

describe("fireLinkKind — 흐름 대시 링크 분류(세대 경계 판정)", () => {
  // cites 링크는 항상 source=신(인용자)→target=구(피인용). 판정은 BFS 최단거리 깊이 맵으로:
  //   조상 사슬 self(0)→B(1)→C(2)→D(3), 후손 사슬 self(0)←Y(1)←Z(2)←W(3).
  //   anc = dTgt===dSrc+1(self는 깊이 0), desc = dSrc===dTgt+1. 형제(같은 깊이)·교차는 배제.
  const self = "A";
  const ancDepth = new Map([["B", 1], ["C", 2], ["D", 3]]);
  const descDepth = new Map([["Y", 1], ["Z", 2], ["W", 3]]);

  it("조상 사슬 간선(깊이 +1)만 anc — self→조상·조상→더깊은조상", () => {
    expect(fireLinkKind("A", "B", ancDepth, descDepth, self)).toBe("anc"); // self(0)→B(1)
    expect(fireLinkKind("B", "C", ancDepth, descDepth, self)).toBe("anc"); // B(1)→C(2)
    expect(fireLinkKind("C", "D", ancDepth, descDepth, self)).toBe("anc"); // C(2)→D(3)
  });
  it("후손 사슬 간선(깊이 +1)만 desc — 후손→self·더깊은후손→후손", () => {
    expect(fireLinkKind("Y", "A", ancDepth, descDepth, self)).toBe("desc"); // Y(1)→self(0)
    expect(fireLinkKind("Z", "Y", ancDepth, descDepth, self)).toBe("desc"); // Z(2)→Y(1)
    expect(fireLinkKind("W", "Z", ancDepth, descDepth, self)).toBe("desc"); // W(3)→Z(2)
  });
  it("같은 세대 형제끼리의 인용은 null (금/청 오채색 방지 — 버그 회귀 가드)", () => {
    // 후손 형제: T5(깊이2)→RoBERTa(깊이2) 유형 — 둘 다 desc지만 depth 차 0.
    expect(fireLinkKind("Z", "Z2", ancDepth, new Map([...descDepth, ["Z2", 2]]), self)).toBeNull();
    // 조상 형제: LayerNorm(깊이2)→Adam(깊이2) 유형 — 둘 다 anc지만 depth 차 0.
    expect(fireLinkKind("C", "C2", new Map([...ancDepth, ["C2", 2]]), descDepth, self)).toBeNull();
    // 직계 1세대 형제(둘 다 깊이 1).
    expect(fireLinkKind("B", "B2", new Map([...ancDepth, ["B2", 1]]), descDepth, self)).toBeNull();
  });
  it("세대를 건너뛰는(+2 이상) 교차 인용은 null", () => {
    expect(fireLinkKind("A", "C", ancDepth, descDepth, self)).toBeNull(); // self(0)→C(2): +2
    expect(fireLinkKind("W", "A", ancDepth, descDepth, self)).toBeNull(); // W(3)→self(0): +3
  });
  it("한쪽 끝만 점화 집합에 있는 링크는 null (대롱대롱 방지)", () => {
    expect(fireLinkKind("A", "Q", ancDepth, descDepth, self)).toBeNull();
    expect(fireLinkKind("Q", "B", ancDepth, descDepth, self)).toBeNull();
  });
  it("점화와 무관한 링크는 null", () => {
    expect(fireLinkKind("P", "Q", ancDepth, descDepth, self)).toBeNull();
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

import { fireEdges } from "@/graph/view3";

describe("fireEdges — 점화 간선 필터의 단일 출처", () => {
  const links = [
    { source: "A", target: "B", type: "cites", tier: "load", directed: true },
    { source: "B", target: "C", type: "cites", tier: "nominal", directed: true }, // 명목 제외
    { source: "C", target: "D", type: "cites", directed: true }, // tier 없음 → 제외
    { source: "X", target: "Y", type: "semantic", directed: false }, // 비인용 제외
    { source: "Y", target: "Z", type: "concept", directed: true }, // 비인용 제외
  ];

  it("load 인용만 통과시킨다", () => {
    const out = fireEdges(links as any);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: "A", target: "B", tier: "load" });
  });

  it("명목·tier없음·semantic·concept은 모두 제외", () => {
    const out = fireEdges(links as any);
    const kinds = out.map((l) => `${l.type}:${(l as any).tier ?? "none"}`);
    expect(kinds).toEqual(["cites:load"]);
  });

  it("빈 배열은 빈 배열", () => {
    expect(fireEdges([])).toEqual([]);
  });
});
