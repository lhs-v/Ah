/**
 * 이동 소형 그래프(기관 스펙 §8) — 서버에서 한 번 돌려 정적 SVG로 내려보내는 레이아웃의 **결정론**이 계약이다.
 * d3-force를 쓰지 않는다(D10 — 스펙 §8 문언 정정): 난수 없는 고정 반복 배치라 같은 입력 = 같은 좌표.
 */
import { describe, it, expect } from "vitest";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph, MOVEMENT_MAX_NODES } from "@/app/institutions/movement-layout";

const nodes = [
  { id: "g", slug: "google", name: "Google", papers: 9 },
  { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4 },
  { id: "m", slug: "meta", name: "Meta", papers: 2 },
];
const moves = [
  { fromId: "d", toId: "m", authorId: "a", authorName: "Alice A" },
  { fromId: "d", toId: "m", authorId: "b", authorName: "Bob B" },
  { fromId: "m", toId: "g", authorId: "c", authorName: "Carol C" },
  { fromId: "g", toId: "d", authorId: "d", authorName: "Dan D" }, // 같은 계열 안 — 접은 열(movement.ts foldColumns)에선 이동이 아니다
];
/** 계열 한 규칙(family.ts)의 topOf 자리 — d는 g의 산하. */
const family = { topOf: (id: string) => (id === "d" ? "g" : id) };

describe("buildMovementGraph", () => {
  it("간선은 (from,to)별 **서로 다른 저자**(movement.ts moversByPair)의 이름(툴팁 재료)·이름 오름, 노드는 편수 내림 → 이름 오름", () => {
    const g = buildMovementGraph(nodes, moves);
    expect(g.nodes.map((n) => n.slug)).toEqual(["google", "google-deepmind", "meta"]);
    const dm = g.edges.find((e) => e.from === "d" && e.to === "m")!;
    expect(dm.authors).toEqual(["Alice A", "Bob B"]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["d>m", "g>d", "m>g"]); // from·to 오름(결정론)
  });
  it("같은 사람이 같은 쌍을 두 번 옮겨도 1명 — 동명이인은 두 명(이름이 아니라 저자로 센다)", () => {
    const g = buildMovementGraph(nodes, [
      { fromId: "d", toId: "m", authorId: "a", authorName: "Alice A" },
      { fromId: "d", toId: "m", authorId: "a", authorName: "Alice A" }, // A→B→A→B의 둘째 d→m
      { fromId: "d", toId: "m", authorId: "a2", authorName: "Alice A" }, // 다른 사람, 같은 이름
    ]);
    expect(g.edges).toEqual([{ from: "d", to: "m", authors: ["Alice A", "Alice A"] }]);
  });
  it("노드 상한 — 편수 상위 MOVEMENT_MAX_NODES개만, 잘린 노드의 간선도 사라진다", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, slug: `s${i}`, name: `N${String(i).padStart(2, "0")}`, papers: 60 - i }));
    const g = buildMovementGraph(many, [{ fromId: "n0", toId: "n59", authorId: "x", authorName: "X" }]);
    expect(MOVEMENT_MAX_NODES).toBe(50);
    expect(g.nodes).toHaveLength(50);
    expect(g.edges).toEqual([]);
  });
  it("자기 간선(from===to)은 이동이 아니다", () => {
    expect(buildMovementGraph(nodes, [{ fromId: "g", toId: "g", authorId: "x", authorName: "X" }]).edges).toEqual([]);
  });
});

describe("collapseMovementNodes — '상위로 접기'", () => {
  // 11-16 행위 변경: 전엔 자식 편수를 더했다(g 9 + d 4 = 13). 두 자식에 걸린 논문이 두 번 세어져 실DB Google이 59(distinct 50)였다.
  it("계열 맨 위(family.topOf)만 남기고 편수는 계열 distinct 편수(familyPapers — 합이 아니다) · 산하 노드는 지운다", () => {
    const c = collapseMovementNodes(nodes, family, new Map([["g", 11], ["d", 4], ["m", 2]]));
    expect(c.map((n) => [n.slug, n.papers])).toEqual([["google", 11], ["meta", 2]]);
  });
  it("맨 위가 목록 밖이면 자기 자신으로 남는다(상한에 잘린 상위 — 노드가 증발하지 않는다) · 계열 수가 없으면 자기 편수", () => {
    const orphan = [{ id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4 }];
    expect(collapseMovementNodes(orphan, family, new Map())).toEqual(orphan);
  });
});

describe("layoutMovementGraph — 결정론", () => {
  const g = buildMovementGraph(nodes, moves);
  it("같은 입력 = 같은 좌표(두 번 돌려 동일)", () => {
    expect(layoutMovementGraph(g)).toEqual(layoutMovementGraph(g));
  });
  it("좌표는 캔버스 안, 반경은 force-config nodeRadius(편수)", () => {
    const l = layoutMovementGraph(g);
    for (const n of l.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(n.r);
      expect(n.x).toBeLessThanOrEqual(l.width - n.r);
      expect(n.y).toBeGreaterThanOrEqual(n.r);
      expect(n.y).toBeLessThanOrEqual(l.height - n.r);
    }
    expect(l.nodes.find((n) => n.slug === "google")!.r).toBeCloseTo(7 + Math.sqrt(9) * 2, 6);
  });
  it("노드 0개면 빈 레이아웃(페이지가 블록째 생략)", () => {
    expect(layoutMovementGraph({ nodes: [], edges: [] }).nodes).toEqual([]);
  });
});
