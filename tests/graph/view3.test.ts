import { describe, it, expect } from "vitest";
import { makeTimeToRadius, initialAngle, laneSectors, R_MAX } from "@/graph/view3";
import { cohortSet, convexHull } from "@/graph/view3";

describe("makeTimeToRadius — 등면적 스케일", () => {
  it("최소 시점은 중심 근처, 최대 시점은 R_MAX 근처", () => {
    const counts = new Map([[2013, 2], [2015, 5], [2020, 20]]);
    const f = makeTimeToRadius(counts);
    expect(f(2013)).toBeLessThan(f(2020)!);
    expect(f(2020)).toBeLessThanOrEqual(R_MAX + 1e-6);
    expect(f(2013)).toBeGreaterThanOrEqual(0);
  });

  it("논문이 몰린 연대일수록 반지름 증가가 완만하다(면적 비례) — 단조 증가는 유지", () => {
    const counts = new Map([[2013, 1], [2014, 1], [2015, 100]]);
    const f = makeTimeToRadius(counts);
    expect(f(2014)).toBeGreaterThan(f(2013)!);
    expect(f(2015)).toBeGreaterThan(f(2014)!);
  });

  it("무날짜(null)는 null을 반환한다", () => {
    const f = makeTimeToRadius(new Map([[2013, 1]]));
    expect(f(null)).toBeNull();
  });

  it("단일 연도 맵·경계값(minY, maxY)을 처리한다", () => {
    const f = makeTimeToRadius(new Map([[2020, 5]]));
    // minY=2020, maxY=2021. t<=minY → frac 0 → R_MIN 근처(작은 값). t>=maxY → frac 1 → R_MAX.
    expect(f(2020)).toBeLessThan(f(2021)!);
    expect(f(2021)).toBeLessThanOrEqual(R_MAX + 1e-6);
    expect(f(2020.5)).toBeGreaterThan(f(2020)!); // 연 내부 보간 단조
  });
});

describe("laneSectors — 각도 등면적 배분 (§5)", () => {
  const lanes = ["NLP·LLM", "Vision", "기타"];

  it("span 합 = 2π, 각 span이 count 비례", () => {
    const counts = new Map([["NLP·LLM", 50], ["Vision", 30], ["기타", 20]]); // total 100
    const sectors = laneSectors(counts, lanes);
    const sum = [...sectors.values()].reduce((a, s) => a + s.span, 0);
    expect(sum).toBeCloseTo(2 * Math.PI, 9);
    // count 비례: NLP 50% = π, Vision 30% = 0.6π, 기타 20% = 0.4π
    expect(sectors.get("NLP·LLM")!.span).toBeCloseTo(2 * Math.PI * 0.5, 9);
    expect(sectors.get("Vision")!.span).toBeCloseTo(2 * Math.PI * 0.3, 9);
    expect(sectors.get("기타")!.span).toBeCloseTo(2 * Math.PI * 0.2, 9);
  });

  it("lanes 순서대로 누적 — start가 앞 섹터 span 합", () => {
    const counts = new Map([["NLP·LLM", 50], ["Vision", 30], ["기타", 20]]);
    const sectors = laneSectors(counts, lanes);
    expect(sectors.get("NLP·LLM")!.start).toBeCloseTo(0, 9);
    expect(sectors.get("Vision")!.start).toBeCloseTo(2 * Math.PI * 0.5, 9);
    expect(sectors.get("기타")!.start).toBeCloseTo(2 * Math.PI * 0.8, 9);
  });

  it("total 0 → 균등 분할 폴백", () => {
    const sectors = laneSectors(new Map(), lanes);
    const uniform = (2 * Math.PI) / lanes.length;
    for (const lane of lanes) expect(sectors.get(lane)!.span).toBeCloseTo(uniform, 9);
    expect([...sectors.values()].reduce((a, s) => a + s.span, 0)).toBeCloseTo(2 * Math.PI, 9);
  });

  it("count 0인 lane → span 0 (그 lane은 폭 없는 섹터)", () => {
    const counts = new Map([["NLP·LLM", 10], ["Vision", 0]]); // 기타 미등재=0
    const sectors = laneSectors(counts, lanes);
    expect(sectors.get("NLP·LLM")!.span).toBeCloseTo(2 * Math.PI, 9);
    expect(sectors.get("Vision")!.span).toBe(0);
    expect(sectors.get("기타")!.span).toBe(0);
  });
});

describe("initialAngle — 섹터 중심각 + 결정적 지터", () => {
  const lanes = ["NLP·LLM", "Vision", "기타"];
  const counts = new Map([["NLP·LLM", 50], ["Vision", 30], ["기타", 20]]);
  const sectors = laneSectors(counts, lanes);

  it("지터가 자기 섹터 안에 머묾 (여러 id 표본, span의 ±40% 이내)", () => {
    const sec = sectors.get("Vision")!;
    const center = sec.start + sec.span / 2;
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const a = initialAngle("Vision", id, sectors);
      expect(Math.abs(a - center)).toBeLessThanOrEqual(sec.span * 0.4 + 1e-9);
    }
  });

  it("서로 다른 섹터의 노드는 서로 다른 각도대", () => {
    const nlp = initialAngle("NLP·LLM", "id1", sectors);
    const vis = initialAngle("Vision", "id1", sectors);
    expect(nlp).not.toBeCloseTo(vis, 3);
  });

  it("id가 같으면 결정적으로 같은 각을 준다 (좌표 안정성)", () => {
    expect(initialAngle("Vision", "same", sectors)).toBe(initialAngle("Vision", "same", sectors));
  });

  it("sectors에 없는 lane은 0 반환 (NaN 금지, 현행 idx<0 폴백과 동형)", () => {
    const a = initialAngle("존재하지않음", "id1", sectors);
    expect(a).toBe(0);
    expect(Number.isNaN(a)).toBe(false);
  });

  it("count 0인 lane 노드는 그 섹터 start 각을 반환 (span 0 → 지터 0, NaN 금지)", () => {
    // 기타 미등재(=count 0) → span 0 섹터. 지터=0이라 노드는 start 각에 고정.
    const zeroSectors = laneSectors(new Map([["NLP·LLM", 50], ["Vision", 30]]), lanes);
    expect(zeroSectors.get("기타")!.span).toBe(0);
    const a = initialAngle("기타", "id1", zeroSectors);
    expect(a).toBeCloseTo(zeroSectors.get("기타")!.start, 9);
    expect(Number.isNaN(a)).toBe(false);
  });
});

describe("cohortSet — 동시대 (±2분기)", () => {
  const nodes = [
    { id: "self", t: 2020.0 },
    { id: "near", t: 2020.4 },   // +0.4년 = 1.6분기 이내
    { id: "far", t: 2021.0 },    // +1년 = 4분기 초과
    { id: "undated", t: null as number | null },
  ];
  it("자신 포함 ±2분기(0.5년) 내 노드를 모은다", () => {
    const s = cohortSet("self", nodes);
    expect(s.has("self")).toBe(true);
    expect(s.has("near")).toBe(true);
    expect(s.has("far")).toBe(false);
    expect(s.has("undated")).toBe(false);
  });
  it("기준 노드가 무날짜면 빈 집합", () => {
    expect(cohortSet("undated", nodes).size).toBe(0);
  });
  it("selfId가 nodes에 없으면 빈 집합", () => {
    expect(cohortSet("nonexistent", nodes).size).toBe(0);
  });
});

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

import { dimSet, lineageChain } from "@/graph/view3";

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

describe("dimSet — k홉 무방향(이관)", () => {
  const nodes = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "z" }];
  const links = [
    { source: "a", target: "b", type: "cites" },
    { source: "b", target: "c", type: "semantic" },
  ];
  it("시드에서 depth 홉 이내만 visible, 시드 없으면 null", () => {
    expect(dimSet(nodes, links, new Set(), 2)).toBeNull();
    const s = dimSet(nodes, links, new Set(["a"]), 1)!;
    expect(s.has("a")).toBe(true);
    expect(s.has("b")).toBe(true);
    expect(s.has("c")).toBe(false); // 2홉
    expect(s.has("z")).toBe(false); // 무연결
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

import { routeCitationPath, pathPointAt, taperWidths, tickLevels, projectToRing } from "@/graph/view3";

describe("routeCitationPath — 시간 존중 라우팅 (§3.1)", () => {
  it("모든 점의 반지름이 피인용 링(rt) 이상이고, 시작·끝이 정확하다", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 300, y: 0 }); // rs=500, rt=300
    expect(pts[0]).toEqual({ x: 0, y: 500 });
    expect(pts[pts.length - 1].x).toBeCloseTo(300, 0);
    const rMin = Math.min(...pts.map((p) => Math.hypot(p.x, p.y)));
    expect(rMin).toBeGreaterThanOrEqual(300 - 1e-6);
  });
  it("같은 각도(Δθ≈0)면 순수 방사 하강 — 원호 구간 소멸", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 0, y: 300 });
    for (const p of pts) expect(Math.abs(p.x)).toBeLessThan(1e-6);
  });
  it("반대편(Δθ=π)이라도 중심을 침범하지 않는다", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 0, y: -300 });
    expect(Math.min(...pts.map((p) => Math.hypot(p.x, p.y)))).toBeGreaterThanOrEqual(300 - 1e-6);
  });
});

describe("pathPointAt — 호길이 비례 보간 (draw-on 스윕용)", () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  it("t=0 시작·t=1 끝·t=0.5 중간", () => {
    expect(pathPointAt(pts, 0)).toEqual({ x: 0, y: 0 });
    expect(pathPointAt(pts, 1)).toEqual({ x: 10, y: 10 });
    expect(pathPointAt(pts, 0.5)).toEqual({ x: 10, y: 0 });
  });
});

describe("taperWidths — 인용자 굵게→피인용 가늘게 (§3.2)", () => {
  it("선형 감소 n분절", () => {
    const w = taperWidths(4, 2.2, 0.5);
    expect(w).toHaveLength(4);
    expect(w[0]).toBeCloseTo(2.2);
    expect(w[3]).toBeCloseTo(0.5);
    expect(w[1]).toBeGreaterThan(w[2]);
  });
});

describe("tickLevels — 눈금 3층 (§5)", () => {
  it("줌아웃=5년만, 기본=연, 확대=분기", () => {
    expect(tickLevels(0.3)).toMatchObject({ five: true, yearly: false, quarterly: false });
    expect(tickLevels(1.0)).toMatchObject({ five: true, yearly: true, quarterly: false });
    expect(tickLevels(3.0)).toMatchObject({ five: true, yearly: true, quarterly: true });
  });
});

describe("projectToRing — 드래그 링 슬라이드 (§5)", () => {
  it("임의 좌표를 반지름 r 원 위로 투영 (각도 보존)", () => {
    const p = projectToRing(3, 4, 10); // r=5 방향 유지 → 확대
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(10);
    expect(p.x / p.y).toBeCloseTo(3 / 4);
  });
  it("원점은 각도 미상 — 12시 방향 폴백", () => {
    const p = projectToRing(0, 0, 10);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(10);
  });
});
