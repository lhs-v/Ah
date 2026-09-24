/**
 * 엔티티 지도 순수 클라 헬퍼(엔티티 지도 스펙 §4 · 골격 Task 6). canvas·fetch·DOM 없이 규칙만 본다(anchor-ui.test.ts 관례).
 * 다루는 규칙: 라벨 격자(E14) · 전환 타이밍(E15) · 사다리꼴 선(E13) · 비율 링(E11) · 히트 · 연도 범위 재계산(E9) · URL · 빈 상태.
 */
import { describe, it, expect } from "vitest";
import {
  EDGE_W_MAX, EDGE_W_MIN, LABEL_GRID_PX, LABEL_MIN_R, T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX,
} from "@/entity-map/vocab";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";
import {
  TRANSITION_TOTAL, dominantOf, easeInOut, edgeKey, edgeWidth, emptyState, entityUrl, hitTest, labelSet, neighborsOf, parseEntityUrl,
  rangeStats, ringArcs, taperedQuad, transitionAt, type ScreenNode,
} from "@/app/graph/entity-map-ui";

const sn = (id: string, x: number, y: number, r: number, papers: number): ScreenNode => ({ id, x, y, r, papers });
const node = (id: string, paperIds: string[] = []): EntityNode => ({
  id, kind: "institution", slug: id, name: id, papers: paperIds.length, fractional: paperIds.length, paperIds,
  years: [], medianYear: null, span: null, anchorShare: [], dominant: null, parentId: null, hullGroup: null,
  selfCites: 0, inLoad: 0, outLoad: 0,
});
const edge = (kind: EntityEdge["kind"], source: string, target: string, evidence: EntityEdge["evidence"]): EntityEdge => ({
  source, target, kind, count: evidence.length, weight: 1, norm: 1, shown: true, evidence,
});
const mapOf = (over: Partial<EntityMap>): EntityMap => ({
  lens: "institution", collapsed: true, nodes: [], edges: [], others: { count: 0, list: [] },
  years: { min: 2020, max: 2021, histogram: {} }, anchors: [], papers: {}, layouts: { time: {}, force: {} }, hulls: [],
  ...over,
});
/** -0을 0으로 바꾸고 소수 셋째 자리에서 반올림(toEqual은 -0과 0을 가른다). */
const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1000) / 1000 + 0, y: Math.round(p.y * 1000) / 1000 + 0 });

describe("labelSet — 격자 칸당 1개(E14)", () => {
  it("같은 칸이면 편수 큰 것 하나 · 반지름 < LABEL_MIN_R 생략 · 다른 칸은 각자", () => {
    expect(LABEL_GRID_PX).toBe(100);
    expect(LABEL_MIN_R).toBe(6);
    const nodes = [sn("a", 10, 10, 10, 5), sn("b", 50, 50, 10, 3), sn("c", 150, 10, 5, 9), sn("e", 250, 250, 7, 1)];
    expect([...labelSet(nodes, [])].sort()).toEqual(["a", "e"]);
  });

  it("격자 예외 — always(선택·호버·이웃)는 칸이 차도, 반지름이 작아도 붙고 다른 노드의 칸을 뺏지 않는다", () => {
    const nodes = [sn("a", 10, 10, 10, 5), sn("d", 60, 60, 8, 1), sn("c", 150, 10, 5, 9)];
    expect([...labelSet(nodes, ["d", "c"])].sort()).toEqual(["a", "c", "d"]);
    expect([...labelSet(nodes, ["zz"])].sort()).toEqual(["a"]);   // 화면에 없는 id는 무시
  });

  it("동률(편수 같음)은 반지름 큰 쪽 → id asc", () => {
    expect([...labelSet([sn("b", 10, 10, 9, 2), sn("a", 20, 20, 9, 2), sn("c", 30, 30, 12, 2)], [])]).toEqual(["c"]);
    expect([...labelSet([sn("b", 10, 10, 9, 2), sn("a", 20, 20, 9, 2)], [])]).toEqual(["a"]);
  });
});

describe("easeInOut · transitionAt — 200 페이드아웃 → 700 이동 → 200 페이드인(E15)", () => {
  it("easeInOut: 0→0 · 0.5→0.5 · 1→1 · 범위 밖은 자른다 · 앞쪽은 느리다", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    expect(easeInOut(0.25)).toBeLessThan(0.25);
    expect(easeInOut(0.75)).toBeGreaterThan(0.75);
  });

  it("상수 핀과 총 길이", () => {
    expect([T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX]).toEqual([200, 700, 5, 200]);
    expect(TRANSITION_TOTAL).toBe(1300);
  });

  it("선 알파: 0~200 1→0 · 이동 중 0 · 최대 지연 뒤 이동 끝(1100)부터 200 동안 0→1", () => {
    expect(transitionAt(0, 0, false).edgeAlpha).toBe(1);
    expect(transitionAt(100, 0, false).edgeAlpha).toBeCloseTo(0.5);
    expect(transitionAt(200, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(900, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(1100, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(1200, 7, false).edgeAlpha).toBeCloseTo(0.5);   // 선 알파는 order와 무관
    expect(transitionAt(1300, 0, false)).toEqual({ edgeAlpha: 1, move: 1, done: true });
    expect(transitionAt(1299, 0, false).done).toBe(false);
  });

  it("이동: 페이드아웃 뒤 order·T_STAGGER 지연(상한 T_STAGGER_MAX)부터 T_MOVE 동안 ease-in-out", () => {
    expect(transitionAt(200, 0, false).move).toBe(0);
    expect(transitionAt(550, 0, false).move).toBeCloseTo(0.5);
    expect(transitionAt(900, 0, false).move).toBe(1);
    expect(transitionAt(250, 10, false).move).toBe(0);                  // 지연 50
    expect(transitionAt(600, 10, false).move).toBeCloseTo(0.5);
    expect(transitionAt(399, 1000, false).move).toBe(0);               // 지연 상한 200
    expect(transitionAt(1100, 1000, false).move).toBe(1);
  });

  it("reduced-motion이면 경과와 무관하게 즉시 끝", () => {
    expect(transitionAt(0, 0, true)).toEqual({ edgeAlpha: 1, move: 1, done: true });
    expect(transitionAt(0, 500, true)).toEqual({ edgeAlpha: 1, move: 1, done: true });
  });
});

describe("taperedQuad · edgeWidth — 가늘어지는 선(E13)", () => {
  it("출발 폭 wStart, 도착 폭 wEnd인 사다리꼴 네 꼭짓점(s+ → t+ → t− → s−)", () => {
    const q = taperedQuad({ x: 0, y: 0 }, { x: 10, y: 0 }, 4, 2).map(round);
    expect(q).toEqual([{ x: 0, y: 2 }, { x: 10, y: 1 }, { x: 10, y: -1 }, { x: 0, y: -2 }]);
    const v = taperedQuad({ x: 0, y: 0 }, { x: 0, y: 10 }, 2, 0).map(round);
    expect(v).toEqual([{ x: -1, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 10 }, { x: 1, y: 0 }]);
  });

  it("길이 0이면 퇴화(점 넷) — NaN 없음", () => {
    const q = taperedQuad({ x: 3, y: 4 }, { x: 3, y: 4 }, 4, 1);
    expect(q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it("굵기 = EDGE_W_MIN + √count, [EDGE_W_MIN, EDGE_W_MAX]로 자름", () => {
    expect(edgeWidth(0)).toBe(EDGE_W_MIN);
    expect(edgeWidth(4)).toBe(EDGE_W_MIN + 2);
    expect(edgeWidth(10_000)).toBe(EDGE_W_MAX);
    expect(edgeWidth(-3)).toBe(EDGE_W_MIN);
  });
});

describe("ringArcs — 앵커 비율 링(E11)", () => {
  it("각도 합 2π · 0 비율 생략 · 12시 방향에서 시작", () => {
    const arcs = ringArcs([0.5, 0, 0.25, 0.25]);
    expect(arcs.map((a) => a.idx)).toEqual([0, 2, 3]);
    expect(arcs.reduce((s, a) => s + (a.end - a.start), 0)).toBeCloseTo(2 * Math.PI);
    expect(arcs[0].start).toBeCloseTo(-Math.PI / 2);
    expect(arcs[0].end).toBeCloseTo(Math.PI / 2);
    expect(arcs[2].end).toBeCloseTo(1.5 * Math.PI);
  });

  it("합이 1이 아니어도 비율로 나눈다 · 빈 배열·전부 0은 []", () => {
    const arcs = ringArcs([2, 2]);
    expect(arcs[0].end - arcs[0].start).toBeCloseTo(Math.PI);
    expect(ringArcs([])).toEqual([]);
    expect(ringArcs([0, 0])).toEqual([]);
  });
});

describe("hitTest", () => {
  it("가장 위(마지막에 그린) 노드 우선 · 경계 포함 · 빈 곳은 null", () => {
    const nodes = [sn("a", 0, 0, 10, 1), sn("b", 5, 0, 10, 1)];
    expect(hitTest(nodes, 4, 0)).toBe("b");
    expect(hitTest(nodes, -9, 0)).toBe("a");
    expect(hitTest(nodes, -10, 0)).toBe("a");
    expect(hitTest(nodes, 100, 100)).toBeNull();
  });
});

describe("rangeStats — 연도 범위 재계산(E9)", () => {
  const map = mapOf({
    anchors: [{ id: "A0", name: "Zero", hue: "#6f9dff" }, { id: "A1", name: "One", hue: "#5ecb8a" }],
    nodes: [node("n1", ["p1", "p2", "p3"]), node("n2", ["p2"])],
    edges: [
      edge("cite", "n1", "n2", [{ citing: "p2", cited: "p1" }, { citing: "p3", cited: "p1" }]),
      edge("coauthor", "n1", "n2", [{ paper: "p2" }]),
    ],
    papers: {
      p1: { title: "P1", year: 2020, slug: "p1", anchorIdx: 0 },
      p2: { title: "P2", year: 2021, slug: "p2", anchorIdx: 1 },
      p3: { title: "P3", year: null, slug: "p3", anchorIdx: null },
    },
  });

  it("전체 범위 — 연도 없는 논문도 센다", () => {
    const s = rangeStats(map, [2020, 2021]);
    expect(Object.fromEntries(s.papersByNode)).toEqual({ n1: 3, n2: 1 });
    expect(Object.fromEntries(s.countByEdge)).toEqual({ "cite:n1>n2": 2, "coauthor:n1>n2": 1 });
    expect(Object.fromEntries(s.shareByNode)).toEqual({ n1: [0.5, 0.5], n2: [0, 1] }); // 잔여(p3)는 분모에서 빠진다
  });

  it("좁힌 범위 — cite는 인용하는 논문 연도, coauthor·move는 논문 연도 · 연도 없는 논문은 빠진다", () => {
    const a = rangeStats(map, [2020, 2020]);
    expect(Object.fromEntries(a.papersByNode)).toEqual({ n1: 1, n2: 0 });
    expect(Object.fromEntries(a.countByEdge)).toEqual({ "cite:n1>n2": 0, "coauthor:n1>n2": 0 });
    expect(Object.fromEntries(a.shareByNode)).toEqual({ n1: [1, 0], n2: [] }); // 범위 안 논문만으로 색을 다시 센다 · 없으면 []
    const b = rangeStats(map, [2021, 2021]);
    expect(Object.fromEntries(b.papersByNode)).toEqual({ n1: 1, n2: 1 });
    expect(Object.fromEntries(b.countByEdge)).toEqual({ "cite:n1>n2": 1, "coauthor:n1>n2": 1 });
    expect(Object.fromEntries(b.shareByNode)).toEqual({ n1: [0, 1], n2: [0, 1] });
  });

  it("dominantOf — argmax · 동률은 앞 index · [] → null", () => {
    expect(dominantOf([0.25, 0.75])).toBe(1);
    expect(dominantOf([0.5, 0.5])).toBe(0);
    expect(dominantOf([])).toBeNull();
  });
});

describe("neighborsOf · edgeKey", () => {
  it("방향 무관 이웃 집합 · 자기 자신 제외 · 없으면 빈 집합", () => {
    const edges = [{ source: "a", target: "b" }, { source: "c", target: "a" }, { source: "b", target: "c" }];
    expect([...neighborsOf(edges, "a")].sort()).toEqual(["b", "c"]);
    expect(neighborsOf(edges, "d").size).toBe(0);
  });

  it("edgeKey = kind:source>target(같은 쌍의 다른 종류·반대 방향은 다른 키)", () => {
    expect(edgeKey({ kind: "cite", source: "a", target: "b" })).toBe("cite:a>b");
    expect(edgeKey({ kind: "cite", source: "b", target: "a" })).not.toBe("cite:a>b");
    expect(edgeKey({ kind: "move", source: "a", target: "b" })).toBe("move:a>b");
  });
});

describe("entityUrl · parseEntityUrl", () => {
  it("기본값(institution·time)은 생략 · mode=entity는 항상", () => {
    expect(entityUrl("institution", "time").toString()).toBe("mode=entity");
    expect(entityUrl("author", "force").toString()).toBe("mode=entity&lens=author&layout=force");
    expect(entityUrl("institution", "force").toString()).toBe("mode=entity&layout=force");
  });

  it("읽기 — 선행 ? 허용 · 모르는 값·누락은 기본값 · 왕복", () => {
    expect(parseEntityUrl("?mode=entity&lens=author&layout=force")).toEqual({ lens: "author", layout: "force" });
    expect(parseEntityUrl("")).toEqual({ lens: "institution", layout: "time" });
    expect(parseEntityUrl("lens=actor&layout=grid")).toEqual({ lens: "institution", layout: "time" });
    for (const lens of ["institution", "author"] as const) for (const layout of ["time", "force"] as const) {
      expect(parseEntityUrl(entityUrl(lens, layout).toString())).toEqual({ lens, layout });
    }
  });
});

describe("emptyState — 스펙 §4 빈 상태", () => {
  const three = [node("a"), node("b"), node("c")];
  const anchors = [{ id: "A0", name: "Zero", hue: "#6f9dff" }];
  it("노드 < 3 → 문턱 낮추기 안내(렌즈별 단위)", () => {
    expect(emptyState(mapOf({ nodes: [node("a"), node("b")], anchors }), 5)).toContain("문턱");
    expect(emptyState(mapOf({ nodes: [node("a")], anchors }), 5)).toContain("1곳");
    expect(emptyState(mapOf({ lens: "author", nodes: [], anchors }), 5)).toContain("0명");
  });
  it("범위 안 0 → 범위 넓히기 · 앵커 0 → 세로축 안내 · 아니면 null", () => {
    expect(emptyState(mapOf({ nodes: three, anchors }), 0)).toContain("범위");
    expect(emptyState(mapOf({ nodes: three, anchors: [] }), 5)).toContain("앵커");
    expect(emptyState(mapOf({ nodes: three, anchors }), 5)).toBeNull();
  });
});
