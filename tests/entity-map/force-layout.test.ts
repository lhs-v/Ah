/**
 * 관계(힘) 배치(스펙 §3 "관계" · §6)를 검사한다.
 * - 결정론(두 번·입력 순서 뒤섞기) · 상자 안([MAP_PAD, W−PAD]×[MAP_PAD, H−PAD])
 * - 고립 노드는 척력만 받아 연결 노드보다 바깥 · 그룹 자석은 멤버를 모은다(3명 미만 그룹은 자석 없음)
 * - 빈 입력·없는 노드를 가리키는 엣지 안전
 */
import { describe, it, expect } from "vitest";
import { forceLayout } from "@/entity-map/force-layout";
import { MAP_H, MAP_PAD, MAP_W } from "@/entity-map/vocab";
import type { XY } from "@/entity-map/types";

type N = { id: string; slug: string; papers: number; hullGroup: string | null };
const node = (id: string, papers = 3, hullGroup: string | null = null): N => ({ id, slug: id, papers, hullGroup });
const edge = (source: string, target: string, norm = 1) => ({ source, target, norm });
const center = { x: MAP_W / 2, y: MAP_H / 2 };
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

const MANY = Array.from({ length: 30 }, (_, i) => node(`n${String(i).padStart(2, "0")}`, 1 + (i % 7)));
const MANY_EDGES = MANY.slice(1).map((nd, i) => edge(MANY[i].id, nd.id, ((i % 4) + 1) / 4));

describe("forceLayout", () => {
  it("결정론", () => {
    const first = forceLayout(MANY, MANY_EDGES, new Map());
    expect(forceLayout(MANY, MANY_EDGES, new Map())).toEqual(first);
    expect(forceLayout([...MANY].reverse(), [...MANY_EDGES].reverse(), new Map())).toEqual(first);
  });

  it("상자 안", () => {
    const pos = forceLayout(MANY, MANY_EDGES, new Map());
    expect(pos.size).toBe(MANY.length);
    for (const p of pos.values()) {
      expect(p.x).toBeGreaterThanOrEqual(MAP_PAD);
      expect(p.x).toBeLessThanOrEqual(MAP_W - MAP_PAD);
      expect(p.y).toBeGreaterThanOrEqual(MAP_PAD);
      expect(p.y).toBeLessThanOrEqual(MAP_H - MAP_PAD);
    }
  });

  it("고립 노드가 연결 노드보다 중심에서 멀다", () => {
    const nodes = [node("a", 9), node("b", 8), node("c", 7), node("d", 6), node("z", 5)];
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("d", "a"), edge("a", "c")];
    const pos = forceLayout(nodes, edges, new Map());
    const connected = ["a", "b", "c", "d"].map((id) => dist(pos.get(id)!, center));
    expect(dist(pos.get("z")!, center)).toBeGreaterThan(Math.max(...connected));
  });

  it("자석 그룹은 자석 없이보다 무게중심 거리 합이 작다", () => {
    const members = ["n03", "n11", "n19", "n27"];
    const spread = (pos: Map<string, XY>) => {
      const pts = members.map((id) => pos.get(id)!);
      const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
      return pts.reduce((s, p) => s + dist(p, c), 0);
    };
    const without = forceLayout(MANY, MANY_EDGES, new Map());
    const withMagnet = forceLayout(MANY, MANY_EDGES, new Map([["g1", members]]));
    expect(spread(withMagnet)).toBeLessThan(spread(without));
    // 3명 미만 그룹은 자석이 없다 — 좌표가 자석 없는 배치와 같다
    const small = forceLayout(MANY, MANY_EDGES, new Map([["g2", ["n03", "n11"]]]));
    expect(small).toEqual(without);
  });

  it("빈 입력 안전", () => {
    expect(forceLayout([], [], new Map()).size).toBe(0);
    const one = forceLayout([node("solo")], [edge("solo", "ghost"), edge("solo", "solo")], new Map([["g", ["ghost"]]]));
    expect(one.size).toBe(1);
    const p = one.get("solo")!;
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
});
