/**
 * 이동 소형 그래프(기관 스펙 §8) — 서버에서 한 번 돌려 정적 SVG로 내려보내는 레이아웃의 **결정론**이 계약이다.
 * d3-force를 쓰지 않는다(D10 — 스펙 §8 문언 정정): 난수 없는 고정 반복 배치라 같은 입력 = 같은 좌표.
 */
import { describe, it, expect } from "vitest";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph, MOVEMENT_MAX_NODES } from "@/app/institutions/movement-layout";

const nodes = [
  { id: "g", slug: "google", name: "Google", papers: 9, parentId: null },
  { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4, parentId: "g" },
  { id: "m", slug: "meta", name: "Meta", papers: 2, parentId: null },
];
const moves = [
  { fromId: "d", toId: "m", authorName: "Alice A" },
  { fromId: "d", toId: "m", authorName: "Bob B" },
  { fromId: "m", toId: "g", authorName: "Carol C" },
  { fromId: "g", toId: "d", authorName: "Dan D" }, // 같은 상위 안 — collapse 뒤 사라진다(간선 접기는 T3)
];

describe("buildMovementGraph", () => {
  it("간선은 (from,to)별 **저자 이름 집합**(툴팁 재료)·이름 오름, 노드는 편수 내림 → 이름 오름", () => {
    const g = buildMovementGraph(nodes, moves);
    expect(g.nodes.map((n) => n.slug)).toEqual(["google", "google-deepmind", "meta"]);
    const dm = g.edges.find((e) => e.from === "d" && e.to === "m")!;
    expect(dm.authors).toEqual(["Alice A", "Bob B"]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["d>m", "g>d", "m>g"]); // from·to 오름(결정론)
  });
  it("노드 상한 — 편수 상위 MOVEMENT_MAX_NODES개만, 잘린 노드의 간선도 사라진다", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, slug: `s${i}`, name: `N${String(i).padStart(2, "0")}`, papers: 60 - i, parentId: null }));
    const g = buildMovementGraph(many, [{ fromId: "n0", toId: "n59", authorName: "X" }]);
    expect(MOVEMENT_MAX_NODES).toBe(50);
    expect(g.nodes).toHaveLength(50);
    expect(g.edges).toEqual([]);
  });
  it("자기 간선(from===to)은 이동이 아니다", () => {
    expect(buildMovementGraph(nodes, [{ fromId: "g", toId: "g", authorName: "X" }]).edges).toEqual([]);
  });
});

describe("collapseMovementNodes — '상위로 접기'", () => {
  it("자식 편수를 상위로 합치고 자식 노드를 지운다(간선 접기는 T3 collapseToParent의 몫)", () => {
    const c = collapseMovementNodes(nodes);
    expect(c.map((n) => [n.slug, n.papers])).toEqual([["google", 13], ["meta", 2]]);
  });
  it("상위가 목록 밖이면 자기 자신으로 남는다(상한에 잘린 상위 — 노드가 증발하지 않는다)", () => {
    const orphan = [{ id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4, parentId: "zzz" }];
    expect(collapseMovementNodes(orphan)).toEqual(orphan);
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
