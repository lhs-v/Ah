/**
 * 별자리 순수 모듈(지도 UX 스펙 2026-10-23 §1·§7 — src/graph/constellation.ts). 별 앞에서 끊긴 간선(trimSegment) 포함.
 *   최소 신장 트리(사각 배치 → 변 3·대각선 없음) · BFS 순서(뿌리 = 가장 먼저 들어온 별) · 초기 성도 이름 ·
 *   이름 자리가 별과 안 겹침 · 별자리 재료(보이는 별·앞 질문별 실) · 질문 간 흐름 하나(문턱 4 → 없음·5 → 있음·20% 규칙·가장 굵은 하나·제어점).
 *   (잇기 변형 ?lines=curve|hull과 밝기 정규화는 별 빛 정식에서 걷었다 — 선은 직선 하나.)
 */
import { describe, it, expect } from "vitest";
import {
  buildConstellation, constellationName, constellationStep, constellationTitle, constellationTree, lineageFlow, pickNameSpot,
  trimSegment,
  placeLabels,
  FLOW_BEND, SEED_NAME,
} from "@/graph/constellation";

describe("constellationTree — 최소 신장 트리 + BFS", () => {
  // 들어온 순 a(0,0) · b(10,0) · c(10,10) · d(0,10) — 정사각형.
  const ids = ["a", "b", "c", "d"];
  const xs = [0, 10, 10, 0], ys = [0, 0, 10, 10];
  const t = constellationTree(ids, xs, ys);
  const edges = [...t.parent].map(([child, parent]) => [parent, child]);
  const at = (id: string) => ids.indexOf(id);
  const len = ([p, c]: string[]) => Math.hypot(xs[at(p)] - xs[at(c)], ys[at(p)] - ys[at(c)]);

  it("별 4개 사각 배치 → 변 3개, 전부 한 변(대각선 없음)", () => {
    expect(edges).toHaveLength(3);
    for (const e of edges) expect(len(e)).toBe(10);
    const diag = (u: string, v: string) => edges.some(([p, c]) => (p === u && c === v) || (p === v && c === u));
    expect(diag("a", "c")).toBe(false);
    expect(diag("b", "d")).toBe(false);
  });
  it("BFS 순서 — 뿌리 = 가장 먼저 들어온 별, 자식은 들어온 순, 순번 표가 같다", () => {
    expect(t.seq[0]).toBe("a");
    expect(t.parent.has("a")).toBe(false);
    expect(t.seq).toEqual(["a", "b", "d", "c"]);
    expect([...t.order]).toEqual([["a", 0], ["b", 1], ["d", 2], ["c", 3]]);
  });
  it("별 0·1개", () => {
    expect(constellationTree([], [], []).seq).toEqual([]);
    const one = constellationTree(["x"], [5], [5]);
    expect(one.seq).toEqual(["x"]);
    expect(one.parent.size).toBe(0);
  });
  it("그리기 간격 = 총 시간 / n, 최소값 아래로 안 내려간다", () => {
    expect(constellationStep(10, 1200, 40)).toBe(120);
    expect(constellationStep(96, 1200, 40)).toBe(40);
    expect(constellationStep(0, 1200, 40)).toBe(1200);
  });
});

describe("별자리 이름", () => {
  it("초기 성도 이름 — 질문은 라벨, 시드는 '초기 성도'(지도 위는 `초기 성도 · n편`)", () => {
    expect(constellationName({ kind: "seed", label: "시드 묶음" })).toBe(SEED_NAME);
    expect(SEED_NAME).toBe("초기 성도");
    expect(constellationName({ kind: "chat", label: "질문 A" })).toBe("질문 A");
    expect(constellationTitle({ kind: "seed", label: "시드 묶음" }, 96)).toBe("초기 성도 · 96편");
    expect(constellationTitle({ kind: "chat", label: "질문 A" }, 7)).toBe("질문 A");
  });
});

describe("trimSegment — 별 앞에서 끊긴 간선", () => {
  it("양 끝을 각 별의 여유만큼 안쪽으로(방향 유지)", () => {
    expect(trimSegment({ x: 0, y: 0 }, { x: 10, y: 0 }, 2, 3)).toEqual({ x0: 2, y0: 0, x1: 7, y1: 0 });
    const s = trimSegment({ x: 0, y: 0 }, { x: 30, y: 40 }, 5, 10)!; // 길이 50, 단위 (0.6, 0.8)
    expect(s.x0).toBeCloseTo(3, 10); expect(s.y0).toBeCloseTo(4, 10);
    expect(s.x1).toBeCloseTo(24, 10); expect(s.y1).toBeCloseTo(32, 10);
  });
  it("여유보다 짧거나 같으면 그리지 않는다(null) · 같은 점도 null", () => {
    expect(trimSegment({ x: 0, y: 0 }, { x: 5, y: 0 }, 2, 3)).toBeNull();
    expect(trimSegment({ x: 0, y: 0 }, { x: 4, y: 0 }, 2, 3)).toBeNull();
    expect(trimSegment({ x: 1, y: 1 }, { x: 1, y: 1 }, 0, 0)).toBeNull();
  });
});

describe("pickNameSpot — 성도 글씨 자리", () => {
  const w = 60, h = 15, gap = 22;
  const overlaps = (p: { x: number; y: number }, b: { x: number; y: number; r: number }) =>
    !(b.x < p.x - w / 2 - b.r || b.x > p.x + w / 2 + b.r || b.y < p.y - h / 2 - b.r || b.y > p.y + h / 2 + b.r);

  it("무게중심이 비면 그 자리(고리 0)", () => {
    const p = pickNameSpot(100, 100, w, h, gap, [{ x: 300, y: 300, r: 5 }]);
    expect(p).toMatchObject({ ring: 0, dir: 0, x: 100, y: 100 });
  });
  it("별이 무게중심을 막으면 어느 별과도 겹치지 않는 가까운 고리로", () => {
    const blockers = [{ x: 100, y: 100, r: 8 }, { x: 100, y: 78, r: 8 }, { x: 130, y: 100, r: 8 }];
    const p = pickNameSpot(100, 100, w, h, gap, blockers);
    expect(p.ring).toBeGreaterThan(0);
    for (const b of blockers) expect(overlaps(p, b)).toBe(false);
  });
  it("지난 자리가 아직 비었으면 그대로(떨림 방지)", () => {
    const p = pickNameSpot(100, 100, w, h, gap, [], { ring: 2, dir: 3 });
    expect(p).toMatchObject({ ring: 2, dir: 3 });
  });
});

describe("buildConstellation · lineageFlow — 질문 간 흐름 하나", () => {
  const sessions = [
    { id: "s0", atMs: 0, paperIds: ["p1", "p2", "p3", "p4", "p5", "p6"], revisitIds: [] },
    { id: "s1", atMs: 10, paperIds: ["q1", "q2"], revisitIds: [] },
    { id: "s2", atMs: 20, paperIds: Array.from({ length: 30 }, (_, i) => `r${i}`), revisitIds: ["p1"] },
  ];
  const sessionOf = new Map<string, string>();
  for (const s of sessions) for (const id of s.paperIds) sessionOf.set(id, s.id);
  const visible = new Set(sessionOf.keys());
  const cites = (pairs: [string, string][]) => pairs.map(([source, target]) => ({ source, target, type: "cites" }));

  it("재료: 보이는 별만 · 다시 본 별 · 앞 질문별 실(쌍 수 내림차순) · 늦은 질문·자기 질문으로 가는 실은 없다", () => {
    const links = [
      ...cites([["r0", "q1"], ["r1", "p1"], ["r2", "p2"]]),
      { source: { id: "r3" }, target: { id: "p3" }, type: "cites" }, // 라이브러리가 끝을 객체로 바꿔 넣은 링크
      ...cites([["r4", "r5"], ["q1", "r6"]]),                         // 자기 질문 · (q1은 이 별자리 별이 아님)
      { source: "r7", target: "p4", type: "stub" },                   // cites 아님
    ];
    const vis = new Set([...visible].filter((id) => id !== "r29"));
    const c = buildConstellation(sessions[2], sessions, vis, links, sessionOf);
    expect(c.stars).toHaveLength(29);
    expect(c.revisits.has("p1")).toBe(true);
    expect(c.threads.map((t) => [t.from, t.pairs.length])).toEqual([["s0", 3], ["s1", 1]]);
  });

  const centroids = new Map([["s0", { x: 0, y: 0 }], ["s1", { x: 50, y: 50 }], ["s2", { x: 100, y: 0 }]]);
  const pairsOf = (n: number, distinct = n): [string, string][] => Array.from({ length: n }, (_, i) => [`r${i % distinct}`, `p${i}`]);

  it("문턱: 쌍 4(30별 중 인용 별 4 = 13%) → 흐름 없음 · 쌍 5 → 흐름", () => {
    const four = lineageFlow({ id: "s2", starCount: 30 }, [{ from: "s0", name: "앞 질문", pairs: pairsOf(4) }], centroids);
    expect(four).toBeNull();
    const five = lineageFlow({ id: "s2", starCount: 30 }, [{ from: "s0", name: "앞 질문", pairs: pairsOf(5) }], centroids);
    expect(five).toMatchObject({ from: "s0", to: "s2", n: 5, label: "← 앞 질문 · 인용 5" });
  });
  it("20% 규칙: 쌍이 적어도 이 별자리 별의 20% 이상이 인용하면 흐름(인용 별은 중복 없이 센다)", () => {
    const share = lineageFlow({ id: "s2", starCount: 10 }, [{ from: "s0", name: "A", pairs: pairsOf(2) }], centroids);
    expect(share?.n).toBe(2);
    const sameStar = lineageFlow({ id: "s2", starCount: 10 }, [{ from: "s0", name: "A", pairs: pairsOf(4, 1) }], centroids);
    expect(sameStar).toBeNull(); // 쌍 4개지만 인용하는 별은 1개(10%)
  });
  it("앞 질문이 여럿이면 문턱을 넘는 것 중 가장 굵은 하나만", () => {
    const f = lineageFlow(
      { id: "s2", starCount: 30 },
      [{ from: "s1", name: "B", pairs: pairsOf(4) }, { from: "s0", name: "A", pairs: pairsOf(6) }, { from: "s9", name: "C", pairs: pairsOf(5) }],
      centroids,
    );
    expect(f?.from).toBe("s0");
    expect(f?.label).toBe("← A · 인용 6");
  });
  it("곡선: 앞 질문 중심 → 이 별자리 중심, 제어점 = 중점 + 수직(−dy, dx) × 15%", () => {
    const f = lineageFlow({ id: "s2", starCount: 30 }, [{ from: "s0", name: "A", pairs: pairsOf(5) }], centroids)!;
    expect(FLOW_BEND).toBe(0.15);
    expect(f.curve).toMatchObject({ x0: 0, y0: 0, x1: 100, y1: 0, cx: 50 });
    expect(f.curve.cy).toBeCloseTo(15, 10);
    const g = lineageFlow({ id: "s1", starCount: 2 }, [{ from: "s0", name: "A", pairs: pairsOf(1) }], centroids)!;
    expect(g.curve.cx).toBeCloseTo(25 - 50 * 0.15, 10);
    expect(g.curve.cy).toBeCloseTo(25 + 50 * 0.15, 10);
  });
  it("중심을 모르면 없음", () => {
    expect(lineageFlow({ id: "s2", starCount: 30 }, [{ from: "sX", name: "A", pairs: pairsOf(9) }], centroids)).toBeNull();
  });
});

// 지도 연출 4묶음 D — 별자리 별 라벨 겹침(greedy).
describe("placeLabels — 라벨 사각형 겹침 검사", () => {
  it("겹치는 둘 중 우선순위 낮은 쪽을 숨긴다(순서와 무관)", () => {
    const a = { x0: 0, y0: 0, x1: 50, y1: 12 }, b = { x0: 30, y0: 5, x1: 90, y1: 17 };
    expect(placeLabels([a, b], [10, 99])).toEqual([false, true]);
    expect(placeLabels([a, b], [99, 10])).toEqual([true, false]);
  });
  it("겹치지 않으면 둘 다 · 패딩으로 가까우면 겹침으로 본다", () => {
    const a = { x0: 0, y0: 0, x1: 50, y1: 12 }, c = { x0: 56, y0: 0, x1: 90, y1: 12 };
    expect(placeLabels([a, c], [1, 2])).toEqual([true, true]);
    expect(placeLabels([a, c], [1, 2], 4)).toEqual([false, true]); // 틈 6 < 2 × 4
  });
  it("greedy: 숨겨진 라벨은 자리를 막지 않는다", () => {
    const hi = { x0: 0, y0: 0, x1: 40, y1: 10 }, mid = { x0: 30, y0: 0, x1: 70, y1: 10 }, lo = { x0: 60, y0: 0, x1: 100, y1: 10 };
    expect(placeLabels([lo, mid, hi], [1, 2, 3])).toEqual([true, false, true]);
  });
});
