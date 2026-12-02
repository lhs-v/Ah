/**
 * 엔티티 지도 선 계산(스펙 §2 edges · E5·E6·E7 · §6)을 검사한다.
 * - 인용 분수 계수: 분모는 문턱 무관 전체 엔티티 · 거대 저자 논문이 저절로 눌린다
 * - 자기 인용은 선이 아니라 selfCites · inLoad/outLoad = 인용 선 count 합
 * - 공저 1/(k−1) · 이동 묶음
 * - normalize(관측÷기대, 최대 1) · selectShown(노드당 2 ∪ 전체 2N · 동률 규칙)
 * - pruneForPayload(shown ∪ 노드당 상위 HOVER_EDGES_PER_NODE ∪ 이동)
 * - 결정론(같은 입력 두 번·입력 순서 뒤섞기)
 */
import { describe, it, expect } from "vitest";
import {
  citationEdges, coauthorEdges, moveEdges, normalize, pruneForPayload, selectShown, type PaperMembers,
} from "@/entity-map/edges";
import { HOVER_EDGES_PER_NODE } from "@/entity-map/vocab";
import type { EntityEdge } from "@/entity-map/types";

const mem = (entries: [string, PaperMembers][]) => new Map(entries);
const find = (edges: EntityEdge[], s: string, t: string) => edges.find((e) => e.source === s && e.target === t);
const cite = (source: string, target: string, weight: number, count = 1): EntityEdge =>
  ({ source, target, kind: "cite", count, weight, norm: 0, shown: false, evidence: [] });

// cmpStr 단위 테스트는 tests/lib/cmp.test.ts로 옮겼다(감사 A68 — 비교기 한 벌 @/lib/cmp).

describe("citationEdges — 분수 계수(E5·E7)", () => {
  it("거대 저자 논문 두 편의 상호 인용 가중치 < 소형 논문 한 쌍", () => {
    const memberOf = mem([
      ["big1", { allCount: 500, nodes: ["a"] }],
      ["big2", { allCount: 400, nodes: ["b"] }],
      ["s1", { allCount: 2, nodes: ["c"] }],
      ["s2", { allCount: 1, nodes: ["d"] }],
    ]);
    const { edges } = citationEdges(
      [{ citing: "big1", cited: "big2" }, { citing: "big2", cited: "big1" }, { citing: "s1", cited: "s2" }],
      memberOf,
    );
    const mutual = find(edges, "a", "b")!.weight + find(edges, "b", "a")!.weight;
    expect(mutual).toBeCloseTo(2 / (500 * 400), 12);
    expect(find(edges, "c", "d")!.weight).toBeCloseTo(1 / 2, 12);
    expect(mutual).toBeLessThan(find(edges, "c", "d")!.weight);
  });

  it("분모는 노드가 아닌 엔티티도 센다", () => {
    const memberOf = mem([
      ["p1", { allCount: 3, nodes: ["a"] }], // a + 노드가 아닌 둘
      ["p2", { allCount: 2, nodes: ["b"] }],
    ]);
    const { edges } = citationEdges([{ citing: "p1", cited: "p2" }], memberOf);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: "a", target: "b", kind: "cite", count: 1, shown: false });
    expect(edges[0].weight).toBeCloseTo(1 / 6, 12);
    expect(edges[0].evidence).toEqual([{ citing: "p1", cited: "p2" }]);
  });

  it("자기 인용은 엣지가 아니라 selfCites", () => {
    const memberOf = mem([
      ["p1", { allCount: 1, nodes: ["a"] }],
      ["p2", { allCount: 2, nodes: ["a", "b"] }],
    ]);
    const { edges, selfCites } = citationEdges([{ citing: "p1", cited: "p2" }], memberOf);
    expect(edges.map((e) => `${e.source}>${e.target}`)).toEqual(["a>b"]);
    expect(find(edges, "a", "b")!.weight).toBeCloseTo(1 / 2, 12);
    expect(selfCites.get("a")).toBe(1);
    expect(find(edges, "a", "a")).toBeUndefined();
  });

  it("inLoad·outLoad 합", () => {
    const memberOf = mem([
      ["p1", { allCount: 1, nodes: ["a"] }],
      ["p2", { allCount: 1, nodes: ["b"] }],
      ["p3", { allCount: 2, nodes: ["b", "c"] }],
      ["p4", { allCount: 1, nodes: [] }], // 노드 없는 논문 — 선도 load도 없다
    ]);
    const { edges, selfCites, inLoad, outLoad } = citationEdges(
      [
        { citing: "p1", cited: "p2" }, { citing: "p1", cited: "p3" }, { citing: "p2", cited: "p3" },
        { citing: "p4", cited: "p1" }, { citing: "ghost", cited: "p1" },
      ],
      memberOf,
    );
    expect(edges.map((e) => [e.source, e.target, e.count])).toEqual([["a", "b", 2], ["a", "c", 1], ["b", "c", 1]]);
    expect(selfCites.get("b")).toBe(1);
    expect([outLoad.get("a"), outLoad.get("b"), outLoad.get("c") ?? 0]).toEqual([3, 1, 0]);
    expect([inLoad.get("a") ?? 0, inLoad.get("b"), inLoad.get("c")]).toEqual([0, 2, 2]);
    const total = edges.reduce((s, e) => s + e.count, 0);
    expect([...outLoad.values()].reduce((s, v) => s + v, 0)).toBe(total);
    expect([...inLoad.values()].reduce((s, v) => s + v, 0)).toBe(total);
  });
});

describe("coauthorEdges · moveEdges", () => {
  it("공저 1/(k−1)", () => {
    const edges = coauthorEdges([
      { paperId: "P2", allCount: 2, nodeAuthorIds: ["b", "a"] },
      { paperId: "P1", allCount: 4, nodeAuthorIds: ["a", "b"] },
      { paperId: "P3", allCount: 1, nodeAuthorIds: ["a"] }, // 단독 저자 — 선 없음
    ]);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: "a", target: "b", kind: "coauthor", count: 2, shown: false });
    expect(edges[0].weight).toBeCloseTo(1 / 3 + 1, 12);
    expect(edges[0].evidence).toEqual([{ paper: "P1" }, { paper: "P2" }]);
  });

  // 11-16 행위 변경: count = 쌍마다 서로 다른 저자(movement.ts moversByPair) — 전엔 이동 건수라 사람 보기 OpenAI → Anthropic "8명"이 7명이었다.
  it("이동 count는 사람 수 — 같은 저자가 같은 쌍을 두 번 옮겨도 1(weight도 같다) · 근거는 두 번의 논문 모두", () => {
    const edges = moveEdges([
      { fromId: "o", toId: "a", authorSlug: "kim", authorName: "Kim", papers: ["p1"] },
      { fromId: "a", toId: "o", authorSlug: "kim", authorName: "Kim", papers: ["p2"] },
      { fromId: "o", toId: "a", authorSlug: "kim", authorName: "Kim", papers: ["p3"] },
      { fromId: "o", toId: "a", authorSlug: "lee", authorName: "Lee", papers: [null] },
    ]);
    expect(edges.map((e) => [e.source, e.target, e.count, e.weight])).toEqual([["a", "o", 1, 1], ["o", "a", 2, 2]]);
    expect(edges[1].evidence).toEqual([
      { paper: "p1", authorSlug: "kim", authorName: "Kim" },
      { paper: "p3", authorSlug: "kim", authorName: "Kim" },
      { paper: null, authorSlug: "lee", authorName: "Lee" },
    ]);
  });

  it("이동은 (from,to)로 묶고 전부 shown·norm 1 · 같은 곳 이동은 버린다", () => {
    const edges = moveEdges([
      { fromId: "i2", toId: "i1", authorSlug: "kim", authorName: "Kim", papers: ["p9", "p1"] },
      { fromId: "i2", toId: "i1", authorSlug: "lee", authorName: "Lee", papers: ["p1"] },
      { fromId: "i2", toId: "i1", authorSlug: "choi", authorName: "Choi", papers: [null] }, // 현재 소속 도착 — 서재 논문 없음
      { fromId: "i3", toId: "i3", authorSlug: "park", authorName: "Park", papers: ["p2"] },
    ]);
    expect(edges).toEqual([
      { source: "i2", target: "i1", kind: "move", count: 3, weight: 3, norm: 1, shown: true,
        evidence: [
          { paper: "p1", authorSlug: "kim", authorName: "Kim" },
          { paper: "p1", authorSlug: "lee", authorName: "Lee" },
          { paper: "p9", authorSlug: "kim", authorName: "Kim" },
          { paper: null, authorSlug: "choi", authorName: "Choi" }, // null 근거는 맨 뒤
        ] },
    ]);
  });
});

describe("normalize · selectShown(E5)", () => {
  it("normalize 관측÷기대·최대 1", () => {
    // s_A = 3, s_B = 1, s_C = 1, s_D = 3, W = 4 → raw: AB 4/3 · CD 4/3 · AD 8/9 → ÷ 4/3
    const out = normalize([cite("A", "B", 1), cite("C", "D", 1), cite("A", "D", 2)]);
    expect(out.map((e) => e.norm)).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12), expect.closeTo(2 / 3, 12)]);
    expect(Math.max(...out.map((e) => e.norm))).toBeCloseTo(1, 12);
    expect(normalize([])).toEqual([]);
    const mv = moveEdges([{ fromId: "i1", toId: "i2", authorSlug: "kim", authorName: "Kim", papers: [] }]);
    expect(normalize([...mv, cite("A", "B", 1)]).map((e) => e.norm)).toEqual([1, 1]); // 종류별 · move는 그대로
  });

  // 2026-12-02 사용자 "그래프에서 저자 목록 열면 불러오는 중으로 계속 로딩" — GET /api/graph/entity?lens=author가 500이었다: 저자 인용 선
  // 283,497개의 최댓값을 Math.max에 인자로 펼쳐 V8 인자 한도(약 12만)를 넘었다(RangeError: Maximum call stack size exceeded). 팀 보고서끼리의
  // 인용 한 건이 노드 저자 쌍을 곱으로 만든다(Gemini 2.5 → Gemini 1.5 = 426 × 315 = 134,190) — 선 수는 서재와 함께 곱으로 자란다.
  it("선이 30만 개여도 정규화한다 — 최댓값을 인자로 펼치지 않는다(2026-12-02 저자 렌즈 500)", () => {
    const edges: EntityEdge[] = [];
    for (let i = 0; i < 600; i++) for (let j = 0; j < 500; j++) edges.push(cite(`s${i}`, `t${j}`, 1 + ((i * j) % 7)));
    const out = normalize(edges);
    expect(out).toHaveLength(300_000);
    let max = 0;
    for (const e of out) if (e.norm > max) max = e.norm;
    expect(max).toBeCloseTo(1, 12);
  });

  it("selectShown 노드당 2 ∪ 전체 2N·동률 규칙", () => {
    // x→y는 x의 유출 3위이자 y의 유입 3위 — 어느 노드의 상위 2에도 못 든다
    const edges = [cite("x", "p", 5), cite("x", "q", 4), cite("x", "y", 1), cite("r", "y", 3), cite("s", "y", 2)];
    const all = selectShown(edges, 6); // 상한 12 — 후보 4개 전부
    expect(all.filter((e) => e.shown).map((e) => `${e.source}>${e.target}`)).toEqual(["x>p", "x>q", "r>y", "s>y"]);
    const capped = selectShown(edges, 1); // 상한 2 — weight 상위 2
    expect(capped.filter((e) => e.shown).map((e) => `${e.source}>${e.target}`)).toEqual(["x>p", "x>q"]);
    // 동률: weight 같으면 count desc → source → target
    const ties = selectShown([cite("b", "z", 1, 1), cite("a", "z", 1, 1), cite("c", "y", 1, 3)], 1);
    expect(ties.map((e) => e.shown)).toEqual([false, true, true]);
    // move는 상한과 무관하게 shown · 입력은 건드리지 않는다
    const mv = moveEdges([{ fromId: "i1", toId: "i2", authorSlug: "kim", authorName: "Kim", papers: [] }]);
    expect(selectShown([...mv, ...edges], 0).map((e) => e.shown)).toEqual([true, false, false, false, false, false]);
    expect(edges.every((e) => e.shown === false)).toBe(true);
  });
});

describe("pruneForPayload(응답 선 자르기)", () => {
  const co = (source: string, target: string, weight: number): EntityEdge =>
    ({ source, target, kind: "coauthor", count: 1, weight, norm: 0, shown: false, evidence: [] });
  // x의 유출 7개(x→t1..t7, weight 7..1). t7에는 더 강한 유입 6개(y1..y6→t7, weight 10)가 있어
  // x→t7은 x의 유출 7위이자 t7의 유입 7위 — 어느 슬롯의 상위 HOVER_EDGES_PER_NODE(6)에도 못 든다.
  const fan = () => [
    ...Array.from({ length: 7 }, (_, i) => cite("x", `t${i + 1}`, 7 - i)),
    ...Array.from({ length: 6 }, (_, i) => cite(`y${i + 1}`, "t7", 10)),
  ];

  it("노드당 상위 6(유출·유입 각각) 밖의 숨은 선은 버리고, 입력 순서를 지킨다", () => {
    expect(HOVER_EDGES_PER_NODE).toBe(6);
    const out = pruneForPayload(fan());
    const keys = out.map((e) => `${e.source}>${e.target}`);
    expect(keys).not.toContain("x>t7");
    expect(keys).toEqual([
      "x>t1", "x>t2", "x>t3", "x>t4", "x>t5", "x>t6",
      "y1>t7", "y2>t7", "y3>t7", "y4>t7", "y5>t7", "y6>t7",
    ]);
  });

  it("shown 선은 순위와 무관하게 남는다 · 이동은 전부 남는다", () => {
    const edges = fan().map((e) => (e.source === "x" && e.target === "t7" ? { ...e, shown: true } : e));
    expect(pruneForPayload(edges).some((e) => e.source === "x" && e.target === "t7")).toBe(true);
    const mv = moveEdges([
      { fromId: "i1", toId: "i2", authorSlug: "kim", authorName: "Kim", papers: [] },
      { fromId: "i3", toId: "i2", authorSlug: "lee", authorName: "Lee", papers: [] },
    ]).map((e) => ({ ...e, shown: false })); // shown이 아니어도 이동은 싣는다
    expect(pruneForPayload([...mv, ...fan()]).filter((e) => e.kind === "move")).toHaveLength(2);
  });

  it("공저는 맞닿은 선 슬롯 하나로 센다 · 결정론(입력 순서 뒤섞기)", () => {
    // a에 맞닿은 공저 7개(a–b1..b7, weight 7..1). b7은 c1..c6과 더 강한 선 6개 → a–b7은 양 끝 모두 7위.
    const edges = [
      ...Array.from({ length: 7 }, (_, i) => co("a", `b${i + 1}`, 7 - i)),
      ...Array.from({ length: 6 }, (_, i) => co(`b7`, `c${i + 1}`, 10)),
    ];
    const out = pruneForPayload(edges);
    expect(out.some((e) => e.source === "a" && e.target === "b7")).toBe(false);
    expect(out).toHaveLength(12);
    const key = (es: EntityEdge[]) => es.map((e) => `${e.kind}:${e.source}>${e.target}`).sort();
    expect(key(pruneForPayload([...edges].reverse()))).toEqual(key(out));
    expect(key(pruneForPayload([...fan()].reverse()))).toEqual(key(pruneForPayload(fan())));
  });
});

describe("결정론", () => {
  it("결정론(두 번 같은 결과)", () => {
    const memberOf = mem([
      ["p1", { allCount: 3, nodes: ["a", "b"] }],
      ["p2", { allCount: 1, nodes: ["c"] }],
      ["p3", { allCount: 2, nodes: ["c", "b"] }],
    ]);
    const cites = [{ citing: "p1", cited: "p2" }, { citing: "p3", cited: "p1" }, { citing: "p2", cited: "p3" }, { citing: "p1", cited: "p3" }];
    const run = (cs: typeof cites) => {
      const r = citationEdges(cs, memberOf);
      return { ...r, shown: selectShown(normalize(r.edges), 3) };
    };
    const first = run(cites);
    expect(run(cites)).toEqual(first);
    expect(run([...cites].reverse())).toEqual(first); // 입력 순서도 결과를 바꾸지 않는다
  });
});
