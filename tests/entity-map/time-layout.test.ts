/**
 * 시간축 × 앵커 극점 배치(스펙 §3 "시간축" · E12 · §6)를 검사한다.
 * - x는 서재 전체 연도 범위로 고정(노드들의 범위가 아니다) · 한 해 범위·연도 없음은 가운데
 * - y = Σ share·극점 · 잔여는 바닥 띠 · 앵커 1개면 가운데
 * - 세로 밀어내기 뒤 원이 겹치지 않고 x는 그대로 · 원 사이 여백 ≥ NODE_MARGIN(관계 배치와 같은 최소 거리) · 결정론
 * - 활동 막대 구간(한 해면 null)
 */
import { describe, it, expect } from "vitest";
import { timeLayout, activitySpanX, yearX, poleY } from "@/entity-map/time-layout";
import { MAP_H, MAP_PAD, MAP_W, NODE_MARGIN, NODE_OVERLAP_RATIO } from "@/entity-map/vocab";
import { nodeRadius } from "@/graph/force-config";

type N = { id: string; slug: string; papers: number; medianYear: number | null; anchorShare: number[] };
const node = (id: string, medianYear: number | null, anchorShare: number[], papers = 2): N =>
  ({ id, slug: id, papers, medianYear, anchorShare });
const YEARS = { min: 2013, max: 2025 };

describe("timeLayout — 축과 극점", () => {
  it("축은 서재 전체 범위로 고정", () => {
    const pos = timeLayout([node("a", 2013, [1]), node("b", 2019, [1]), node("c", 2025, [1])], YEARS, 1);
    expect(pos.get("a")!.x).toBeCloseTo(MAP_PAD, 6);
    expect(pos.get("b")!.x).toBeCloseTo(MAP_PAD + (6 / 12) * (MAP_W - 2 * MAP_PAD), 6);
    expect(pos.get("c")!.x).toBeCloseTo(MAP_W - MAP_PAD, 6);
    // 노드가 2020~2021에만 있어도 축은 서재 범위(2013~2025)를 쓴다
    const narrow = timeLayout([node("d", 2020, [1]), node("e", 2021, [1])], YEARS, 1);
    expect(narrow.get("d")!.x).toBeCloseTo(yearX(2020, YEARS), 6);
    expect(narrow.get("d")!.x).toBeGreaterThan(MAP_PAD);
    // 한 해뿐인 서재·연도 없는 노드는 가운데
    expect(timeLayout([node("f", 2020, [1])], { min: 2020, max: 2020 }, 1).get("f")!.x).toBe(MAP_W / 2);
    expect(timeLayout([node("g", null, [1])], YEARS, 1).get("g")!.x).toBe(MAP_W / 2);
  });

  it("두 앵커 반반이면 극점 중간", () => {
    const y = (share: number[], k: number) => timeLayout([node("a", 2020, share)], YEARS, k).get("a")!.y;
    expect(poleY(0, 2)).toBe(MAP_PAD);
    expect(poleY(1, 2)).toBe(MAP_H - MAP_PAD);
    expect(y([1, 0], 2)).toBeCloseTo(MAP_PAD, 6);
    expect(y([0, 1], 2)).toBeCloseTo(MAP_H - MAP_PAD, 6);
    expect(y([0.5, 0.5], 2)).toBeCloseTo(MAP_H / 2, 6);
    expect(y([0, 1, 0], 3)).toBeCloseTo(MAP_H / 2, 6);
    expect(y([1], 1)).toBeCloseTo(MAP_H / 2, 6); // 앵커 하나 — 극점이 가운데
  });

  it("앵커 없음은 잔여 띠", () => {
    const pos = timeLayout([node("r", 2020, []), node("a", 2014, [1, 0])], YEARS, 2);
    expect(pos.get("r")!.y).toBeCloseTo(MAP_H - MAP_PAD / 2, 6);
    expect(pos.get("r")!.y).toBeGreaterThan(pos.get("a")!.y);
  });
});

describe("timeLayout — 겹침·결정론", () => {
  const crowd = [
    node("n1", 2020, [0.5, 0.5], 9), node("n2", 2020, [0.5, 0.5], 4), node("n3", 2020, [0.5, 0.5], 1),
    node("n4", 2020, [0.4, 0.6], 16), node("n5", 2021, [0.5, 0.5], 2), node("n6", 2019, [0.5, 0.5], 3),
  ];

  it("밀어내기 뒤 원이 겹치지 않고 x는 불변", () => {
    const pos = timeLayout(crowd, YEARS, 2);
    for (const n of crowd) expect(pos.get(n.id)!.x).toBeCloseTo(yearX(n.medianYear, YEARS), 1);
    for (let i = 0; i < crowd.length; i++) {
      for (let j = i + 1; j < crowd.length; j++) {
        const a = pos.get(crowd[i].id)!, b = pos.get(crowd[j].id)!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        expect(d).toBeGreaterThanOrEqual(nodeRadius(crowd[i].papers) + nodeRadius(crowd[j].papers));
      }
    }
    for (const p of pos.values()) {
      expect(p.y).toBeGreaterThanOrEqual(MAP_PAD / 2);
      expect(p.y).toBeLessThanOrEqual(MAP_H - MAP_PAD / 2);
    }
  });

  it("밀어내기 뒤 원 사이 여백 ≥ NODE_MARGIN", () => {
    const pos = timeLayout(crowd, YEARS, 2);
    for (let i = 0; i < crowd.length; i++) {
      for (let j = i + 1; j < crowd.length; j++) {
        const a = pos.get(crowd[i].id)!, b = pos.get(crowd[j].id)!;
        const ra = nodeRadius(crowd[i].papers), rb = nodeRadius(crowd[j].papers);
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        expect(d - ra - rb).toBeGreaterThanOrEqual(NODE_MARGIN);
        expect(d).toBeGreaterThanOrEqual(NODE_OVERLAP_RATIO * (ra + rb) + 2 * NODE_MARGIN - 0.02); // 최소 거리 식 그대로(0.01 반올림)
      }
    }
  });

  it("결정론", () => {
    const first = timeLayout(crowd, YEARS, 2);
    expect(timeLayout(crowd, YEARS, 2)).toEqual(first);
    expect(timeLayout([...crowd].reverse(), YEARS, 2)).toEqual(first); // 입력 순서와 무관(x asc → slug)
  });

  it("반지름이 다른 쌍 — 조기 종료로 건너뛰지 않는다", () => {
    // a·b는 편수 1(반지름 9), c는 편수 60(반지름 22.49···). x 간격을 1px=1년으로 고정해 정확히 통제한다.
    // minD = 1.2·(rᵢ+rⱼ) + 2·NODE_MARGIN. a-b 간격(38)은 a·b의 minD(37.6)를 넘지만, a-c 간격(39)은 a·c의 minD(53.79···)에 못 미친다 —
    // "dx가 한 쌍의 minD를 넘으면 이후 쌍은 안 본다"는 조기 종료가 있으면 a-c 쌍은 평가되지 않고,
    // b-c만 밀려나도(같은 y 시작이라 초기 겹침은 dx뿐) a-c는 대각 밀림 폭이 모자라 겹친 채로 남는다.
    const PXY = { min: 0, max: 1080 }; // MAP_W − 2·MAP_PAD = 1080 → 1년 = 1px
    const trio = [node("a", 0, [1], 1), node("b", 38, [1], 1), node("c", 39, [1], 60)];
    const pos = timeLayout(trio, PXY, 1);
    for (const n of trio) expect(pos.get(n.id)!.x).toBeCloseTo(yearX(n.medianYear, PXY), 6); // x는 그대로
    for (let i = 0; i < trio.length; i++) {
      for (let j = i + 1; j < trio.length; j++) {
        const a = pos.get(trio[i].id)!, b = pos.get(trio[j].id)!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        expect(d).toBeGreaterThanOrEqual(nodeRadius(trio[i].papers) + nodeRadius(trio[j].papers) + 2 * NODE_MARGIN);
      }
    }
  });
});

describe("activitySpanX", () => {
  it("첫~마지막 연도의 x 구간 · 한 해·null이면 null", () => {
    expect(activitySpanX([2013, 2025], YEARS)).toEqual([MAP_PAD, MAP_W - MAP_PAD]);
    expect(activitySpanX([2020, 2020], YEARS)).toBeNull();
    expect(activitySpanX(null, YEARS)).toBeNull();
  });
});
