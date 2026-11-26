/**
 * 엔티티 지도 순수 클라 헬퍼(엔티티 지도 스펙 §4 · 골격 Task 6). canvas·fetch·DOM 없이 규칙만 본다(anchor-ui.test.ts 관례).
 * 다루는 규칙: 라벨 격자(E14) · 전환 타이밍(E15) · 사다리꼴 선(E13) · 비율 링(E11) · 히트 · 연도 범위 재계산(E9) · URL · 빈 상태.
 */
import { describe, it, expect } from "vitest";
import {
  EDGE_ALPHA_BASE, EDGE_W_MAX, EDGE_W_MAX_DIM, EDGE_W_MIN, FIT_INSET_LEFT, EGO_MIN_GAP, EGO_RINGS, EGO_RING_STEP, HULL_LABEL_HALO_W,
  LABEL_BOX_PAD, LABEL_DIM_INK, LABEL_FONT_PX, LABEL_HALO_ALPHA, LABEL_HALO_W, LABEL_MAX_PX, LABEL_MIN_R, LABEL_NODE_PAD,
  LABEL_PAD_PX, LABEL_TOP_SHARE,
  MIN_VIEWPORT, REF_VIEWPORT, T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX,
} from "@/entity-map/vocab";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";
import {
  TRANSITION_TOTAL, dominantOf, easeInOut, edgeKey, edgeWidth, egoLayout, egoNeighbors, ellipsizePx, emptyState, entityUrl, hitTest,
  labelCandidates, neighborsOf, parseEntityUrl, placeLabels, rangeStats, ringArcs, taperedQuad, topLabelIds, transitionAt,
  type LabelBox, type LabelNode, type ScreenNode,
} from "@/app/graph/entity-map-ui";

const sn = (id: string, x: number, y: number, r: number, papers: number): ScreenNode => ({ id, x, y, r, papers });
const node = (id: string, paperIds: string[] = []): EntityNode => ({
  id, kind: "institution", slug: id, name: id, papers: paperIds.length, fractional: paperIds.length, paperIds,
  years: [], medianYear: null, span: null, anchorShare: [], dominant: null, parentId: null, hullGroup: null,
  selfCites: 0, inLoad: 0, outLoad: 0, citedBy: 0, citeRelations: [],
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

describe("placeLabels — 충돌 기반 라벨 배치(E14 · 시인성 묶음)", () => {
  const ln = (id: string, x: number, y: number, r: number, papers: number, w = 60, h = 14): LabelNode => ({ id, x, y, r, papers, w, h });
  const box = (n: LabelNode, p: { x: number; y: number }): LabelBox => ({ x: p.x, y: p.y, w: n.w, h: n.h });
  const rectsHit = (a: LabelBox, b: LabelBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const circleHit = (b: LabelBox, cx: number, cy: number, rad: number) => {
    const dx = cx - Math.max(b.x, Math.min(cx, b.x + b.w));
    const dy = cy - Math.max(b.y, Math.min(cy, b.y + b.h));
    return dx * dx + dy * dy < rad * rad;
  };
  const A = ln("a", 500, 400, 10, 5);
  const [R, T, B, L] = labelCandidates(A);

  it("상수 핀 · 후보 좌표", () => {
    expect([LABEL_BOX_PAD, LABEL_NODE_PAD, LABEL_MIN_R, LABEL_PAD_PX]).toEqual([3, 2, 6, 4]);
    expect(R).toEqual({ x: 514, y: 393, w: 60, h: 14 });   // 오른쪽 x = nx + r + LABEL_PAD_PX, 세로 가운데
    expect(T).toEqual({ x: 470, y: 372, w: 60, h: 14 });   // 위 가운데
    expect(B).toEqual({ x: 470, y: 414, w: 60, h: 14 });   // 아래 가운데
    expect(L).toEqual({ x: 426, y: 393, w: 60, h: 14 });   // 왼쪽
  });

  it("우선순위 라벨은 항상 배치된다", () => {
    // 선택·호버 노드 자신(forced)은 사방을 껍질 상자로 막아도 · 반지름이 LABEL_MIN_R 미만이어도 R에 놓인다
    const tiny = ln("t", 500, 400, 4, 1);
    const wall = [{ x: 0, y: 0, w: 1160, h: 760 }];
    expect(placeLabels([tiny], ["t"], wall, { forced: ["t"] }).get("t")).toEqual({ x: labelCandidates(tiny)[0].x, y: labelCandidates(tiny)[0].y });
    // priority 이웃(forced 아님)은 자리가 없으면 생략 — 이름은 카드에 있다. 자리가 있으면 작은 반지름이어도 붙는다
    expect(placeLabels([tiny], ["t"], wall).has("t")).toBe(false);
    expect(placeLabels([tiny], ["t"]).has("t")).toBe(true);
    expect(placeLabels([tiny], [], wall).has("t")).toBe(false);
    expect(placeLabels([tiny], []).has("t")).toBe(false);       // priority가 아니면 작은 노드는 생략
    // priority는 편수가 작아도 먼저 자리를 잡는다 — 큰 노드가 비켜 간다
    const big = ln("big", 500, 400, 10, 50);
    const small = ln("s", 580, 400, 8, 1);                       // big의 R 자리 바로 오른쪽
    const out = placeLabels([big, small], ["s"]);
    expect(out.get("s")).toEqual({ x: labelCandidates(small)[0].x, y: labelCandidates(small)[0].y });
    expect(out.get("big")).toEqual({ x: labelCandidates(big)[1].x, y: labelCandidates(big)[1].y }); // R은 s 원에 막혀 T
    expect(placeLabels([small], ["zz"]).size).toBe(1);             // 화면에 없는 priority id는 무시
  });

  it("붐비는 priority 이웃 셋 — 라벨끼리 겹침 0(강제 R 없음)", () => {
    // 가운데 c(선택·forced) 오른쪽에 이웃 셋이 촘촘히 — 예전엔 셋 다 R 강제로 겹겹이 쌓였다
    const c = ln("c", 500, 400, 12, 9, 90);
    const nb = [ln("n1", 540, 395, 9, 3, 100), ln("n2", 545, 412, 9, 2, 100), ln("n3", 535, 380, 9, 1, 100)];
    const all = [c, ...nb];
    const out = placeLabels(all, ["c", "n1", "n2", "n3"], [], { forced: ["c"] });
    expect(out.has("c")).toBe(true);
    const boxes = [...out].map(([id, p]) => box(all.find((n) => n.id === id)!, p));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(rectsHit(boxes[i], boxes[j])).toBe(false);
    expect(out.size).toBeLessThan(all.length); // 다 못 들어가 누군가는 생략됐다(강제였다면 4개 전부)
  });

  it("겹치는 후보는 다음 후보로 간다(R→T→B→L)", () => {
    const at = (c: LabelBox) => ({ x: c.x, y: c.y });
    expect(placeLabels([A], []).get("a")).toEqual(at(R));
    expect(placeLabels([A], [], [R]).get("a")).toEqual(at(T));
    expect(placeLabels([A], [], [R, T]).get("a")).toEqual(at(B));
    expect(placeLabels([A], [], [R, T, B]).get("a")).toEqual(at(L));
    // LABEL_BOX_PAD 안쪽으로 스치기만 해도 겹침 — R 상자 오른쪽 2px 떨어진 상자
    expect(placeLabels([A], [], [{ x: R.x + R.w + 2, y: R.y, w: 10, h: 14 }]).get("a")).toEqual(at(T));
    expect(placeLabels([A], [], [{ x: R.x + R.w + 4, y: R.y, w: 10, h: 14 }]).get("a")).toEqual(at(R));
  });

  it("노드 원과 겹치는 자리는 피한다", () => {
    const other = ln("o", 560, 400, 7, 1); // A의 R 상자(514~574) 안쪽에 원
    const out = placeLabels([A, other], []);
    expect(out.get("a")).toEqual({ x: T.x, y: T.y });
    expect(circleHit(box(A, out.get("a")!), other.x, other.y, other.r + LABEL_NODE_PAD)).toBe(false);
    // LABEL_NODE_PAD만큼 원을 키워 본다 — 원 가장자리가 R 상자 위쪽 모서리(y 393) − 여유 안에 들면 겹침
    const above = ln("u", 540, 393 - LABEL_BOX_PAD - LABEL_NODE_PAD - 6 + 1, 6, 1);
    expect(placeLabels([A, above], []).get("a")).not.toEqual({ x: R.x, y: R.y });
    const clear = ln("u", 540, 393 - LABEL_BOX_PAD - LABEL_NODE_PAD - 6 - 1, 6, 1);
    expect(placeLabels([A, clear], []).get("a")).toEqual({ x: R.x, y: R.y });
  });

  it("전부 막히면 생략", () => {
    const out = placeLabels([A], [], [R, T, B, L]);
    expect(out.has("a")).toBe(false);
    // 노드 원으로 사방이 막혀도 생략
    const ring = [ln("e", 545, 400, 12, 1), ln("n", 500, 364, 12, 1), ln("s", 500, 436, 12, 1), ln("w", 455, 400, 12, 1)];
    expect(placeLabels([A, ...ring], []).has("a")).toBe(false);
  });

  it("껍질 라벨 상자가 먼저 점유한다", () => {
    const hull: LabelBox = { x: 520, y: 380, w: 120, h: 15 };
    const out = placeLabels([A], [], [hull]);
    const got = box(A, out.get("a")!);
    expect(got).not.toEqual(R);
    expect(rectsHit(got, hull)).toBe(false);
    // priority도 껍질 상자를 비켜 갈 수 있으면 비켜 간다(강제 R은 전부 막혔을 때만)
    expect(rectsHit(box(A, placeLabels([A], ["a"], [hull]).get("a")!), hull)).toBe(false);
  });

  it("포커스 뷰 — 흐린 비이웃은 라벨은 없어도 장애물로 남는다", () => {
    const dim = ln("dim", 560, 400, 7, 99); // A의 R 상자 안 · 편수가 커도 labelable이 아니면 라벨 없음
    const out = placeLabels([A, dim], ["a"], [], { labelable: (id) => id === "a" });
    expect(out.get("a")).toEqual({ x: T.x, y: T.y });
    expect(out.has("dim")).toBe(false);
  });

  it("캔버스 밖으로 나가는 후보는 버린다(bounds)", () => {
    const edgeNode = ln("r", 1120, 400, 10, 5); // 기준 캔버스 1160 — R 상자(1134~1194)가 오른쪽 밖
    const out = placeLabels([edgeNode], [], [], { bounds: { w: 1160, h: 760 } });
    const [cr, ct] = labelCandidates(edgeNode);
    expect(out.get("r")).not.toEqual({ x: cr.x, y: cr.y });
    expect(out.get("r")).toEqual({ x: ct.x, y: ct.y }); // T(1090~1150)는 안에 든다
    const rim = ln("c", 1150, 400, 10, 5); // 더 붙으면 R·T·B(가운데 정렬 1120~1180)가 다 밖 — L만 남는다
    expect(placeLabels([rim], [], [], { bounds: { w: 1160, h: 760 } }).get("c")).toEqual({ x: labelCandidates(rim)[3].x, y: labelCandidates(rim)[3].y });
    const corner = ln("k", 1150, 5, 10, 5); // 오른쪽 위 모서리 — 네 후보 전부 밖이면 생략
    expect(placeLabels([corner], [], [], { bounds: { w: 1160, h: 760 } }).has("k")).toBe(false);
    // forced(선택·호버)는 전부 밖이어도 R 강제 · priority만으로는 생략
    const tiny = { w: 20, h: 20 };
    expect(placeLabels([edgeNode], ["r"], [], { bounds: tiny, forced: ["r"] }).get("r")).toEqual({ x: cr.x, y: cr.y });
    expect(placeLabels([edgeNode], ["r"], [], { bounds: tiny }).has("r")).toBe(false);
    expect(placeLabels([edgeNode], [], [], { bounds: tiny }).has("r")).toBe(false);
  });

  it("결정론", () => {
    const nodes = Array.from({ length: 40 }, (_, i) =>
      ln(`n${String(i).padStart(2, "0")}`, 300 + ((i * 37) % 400), 200 + ((i * 53) % 300), 6 + (i % 5), i % 4, 40 + (i % 3) * 20));
    const first = placeLabels(nodes, ["n07", "n13"]);
    expect([...placeLabels([...nodes].reverse(), ["n13", "n07"]).entries()]).toEqual([...first.entries()]);
    expect([...placeLabels(nodes, ["n07", "n13"]).entries()]).toEqual([...first.entries()]);
  });

  it("기준 캔버스(1160×760)에서 격자 50px 노드 60개면 배치 수가 격자 방식보다 줄고 겹침 0", () => {
    // 10열 × 6행, 간격 50px, 캔버스 가운데. 화면 반지름 12~20px(기준 뷰포트 s0≈0.97에서 nodeRadius + RING_W),
    // 라벨 폭 90~110px(12px 라틴 16~18자 — ref-legibility §0 "라벨 폭 100px > 노드 간격 50px")
    const nodes: LabelNode[] = [];
    for (let row = 0; row < 6; row++)
      for (let col = 0; col < 10; col++) {
        const i = row * 10 + col;
        nodes.push(ln(`g${String(i).padStart(2, "0")}`, 355 + col * 50, 255 + row * 50, 12 + (i % 9), 1 + (i % 9), 90 + (i % 3) * 10));
      }
    // 옛 격자 방식(100px 칸당 1개 — 겹침 검사 없음)의 라벨 수
    const gridCount = new Set(nodes.filter((n) => n.r >= LABEL_MIN_R).map((n) => `${Math.floor(n.x / 100)}:${Math.floor(n.y / 100)}`)).size;
    const out = placeLabels(nodes, []);
    expect(gridCount).toBe(24);
    expect(out.size).toBeGreaterThan(0);
    expect(out.size).toBeLessThan(gridCount);
    const boxes = [...out].map(([id, p]) => ({ id, b: box(nodes.find((n) => n.id === id)!, p) }));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(rectsHit(boxes[i].b, boxes[j].b)).toBe(false); // 라벨끼리 0
    for (const { b } of boxes) for (const n of nodes) expect(circleHit(b, n.x, n.y, n.r)).toBe(false); // 라벨–노드 0
  });
});

describe("시인성 — 후광·px 말줄임·위계 2단·엣지 잉크(2026-09-25)", () => {
  it("상수 핀", () => {
    expect(LABEL_FONT_PX).toBe(12);
    expect(EDGE_ALPHA_BASE).toBe(0.15);
    expect(LABEL_MAX_PX).toBe(110);
    expect([LABEL_HALO_W, HULL_LABEL_HALO_W, LABEL_HALO_ALPHA]).toEqual([3, 4, 0.85]);
    expect([EDGE_W_MAX_DIM, EDGE_W_MAX]).toEqual([4, 8]);
    expect([LABEL_TOP_SHARE, LABEL_DIM_INK]).toEqual([0.1, 0.7]);
    expect(REF_VIEWPORT).toEqual({ w: 1440, h: 900 });
    expect(MIN_VIEWPORT).toEqual({ w: 1024, h: 700 });
    expect(FIT_INSET_LEFT).toBe(8); // 맞춤 상자 = 캔버스 − (컨트롤 창 실측 폭 + 이 틈)
  });

  // 글자당 폭을 고정한 가짜 measure — 라틴 6px, 한글 12px(한글이 약 2배라 글자 수 기준이 불공평한 이유), "…" 6px
  const measure = (t: string) => Array.from(t).reduce((w, c) => w + (/[가-힣]/.test(c) ? 12 : 6), 0);

  it("ellipsizePx — 들어가면 그대로 · 넘으면 뒤에서 줄여 … · 폭 ≤ maxPx", () => {
    expect(ellipsizePx("MIT", measure, 110)).toBe("MIT");
    expect(ellipsizePx("a".repeat(18), measure, 108)).toBe("a".repeat(18)); // 경계(= maxPx)는 들어간다
    const latin = ellipsizePx("a".repeat(30), measure, 110);
    expect(latin).toBe(`${"a".repeat(17)}…`);
    expect(measure(latin)).toBeLessThanOrEqual(110);
    const hangul = ellipsizePx("서울대학교 인공지능 대학원 연구소", measure, 110);
    expect(hangul.endsWith("…")).toBe(true);
    expect(measure(hangul)).toBeLessThanOrEqual(110);
    expect(Array.from(hangul).length).toBeLessThan(18); // 같은 폭에 한글은 더 적게
    expect(ellipsizePx("ab cdefgh", measure, 24)).toBe("ab…"); // 끝 공백은 떼고 붙인다
    expect(ellipsizePx("abc", measure, 3)).toBe("…");            // 한 글자도 안 들어가면 …만
  });

  it("topLabelIds — 편수 desc·slug asc 앞 round(n·share)개, 최소 1개", () => {
    const nodes = Array.from({ length: 25 }, (_, i) => ({ id: `id${i}`, slug: `s${String(i).padStart(2, "0")}`, papers: i % 5 }));
    // 25 × 0.1 = 2.5 → 3개(반올림): 편수 4인 id4·id9·id14·… 중 slug 앞 셋
    expect([...topLabelIds(nodes, 0.1)]).toEqual(["id4", "id9", "id14"]);
    expect([...topLabelIds(nodes.slice(0, 3), 0.1)]).toEqual(["id2"]); // 3 × 0.1 → 0이지만 최소 1개
    expect(topLabelIds([], 0.1).size).toBe(0);
    const shuffled = [...nodes].reverse();
    expect([...topLabelIds(shuffled, 0.1)]).toEqual(["id4", "id9", "id14"]); // 결정론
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

describe("egoLayout · egoNeighbors — 포커스 뷰 동심원(E3)", () => {
  const box = { w: 200, h: 100 }; // 중심 (100, 50)
  const TAU = 2 * Math.PI;
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const nb = (id: string, weight: number) => ({ id, weight });
  const posOf = (o: Record<string, { x: number; y: number }>) => new Map(Object.entries(o));
  const rel = (p: { x: number; y: number }) => ({ d: Math.hypot(p.x - 100, p.y - 50), a: Math.atan2(p.y - 50, p.x - 100) });
  /** 두 각의 원 위 차이(0~π). */
  const angDiff = (a: number, b: number) => {
    const d = Math.abs((((a - b) % TAU) + TAU) % TAU);
    return Math.min(d, TAU - d);
  };

  it("상수 핀", () => {
    expect(EGO_RING_STEP).toBe(110);
    expect(EGO_RINGS).toBe(3);
    expect(EGO_MIN_GAP).toBe(26);
  });

  it("순위가 높을수록 안쪽 원", () => {
    // 6 이웃 — 순위 0·1 → 1단(110) · 2·3 → 2단(220) · 4·5 → 3단(330). 방향은 60°씩 떨어뜨려 밀어내기 없음.
    const pos = posOf({ c: { x: 0, y: 0 } });
    const ids = ["f", "e", "d", "c1", "b", "a"]; // weight 6..1 순서와 id 순서를 엇갈리게
    ids.forEach((id, i) => pos.set(id, { x: Math.cos((i * TAU) / 6) * 50, y: Math.sin((i * TAU) / 6) * 50 }));
    const out = egoLayout("c", ids.map((id, i) => nb(id, 6 - i)).reverse(), pos, box);
    expect(out.get("c")).toEqual({ x: 100, y: 50 });
    expect([...out.keys()].sort()).toEqual(["a", "b", "c", "c1", "d", "e", "f"]);
    const radius = ids.map((id) => rel(out.get(id)!).d);
    [110, 110, 220, 220, 330, 330].forEach((r, i) => expect(radius[i]).toBeCloseTo(r, 1));
    // 비이웃은 결과에 없다
    pos.set("z", { x: 5, y: 5 });
    expect(egoLayout("c", [nb("a", 1)], pos, box).has("z")).toBe(false);
    // 동률 weight는 id asc가 앞 순위(안쪽)
    const tie = egoLayout("c", [nb("b", 1), nb("a", 1)], posOf({ c: { x: 0, y: 0 }, a: { x: 10, y: 0 }, b: { x: -10, y: 0 } }), box);
    expect(rel(tie.get("a")!).d).toBeCloseTo(110, 1);
    expect(rel(tie.get("b")!).d).toBeCloseTo(220, 1);
  });

  it("각도는 원래 방향을 유지한다", () => {
    const pos = posOf({ c: { x: 500, y: 300 }, r: { x: 600, y: 300 }, u: { x: 500, y: 100 }, dl: { x: 400, y: 400 } });
    const out = egoLayout("c", [nb("r", 3), nb("u", 2), nb("dl", 1)], pos, box);
    expect(out.get("r")).toEqual({ x: 210, y: 50 }); // 오른쪽 · 1단
    expect(out.get("u")).toEqual({ x: 100, y: -170 }); // 위(y 감소) · 2단
    expect(rel(out.get("dl")!).a).toBeCloseTo(Math.atan2(100, -100), 3); // 왼쪽 아래 · 3단
    expect(rel(out.get("dl")!).d).toBeCloseTo(330, 1);
  });

  it("같은 원 위 이웃은 EGO_MIN_GAP 이상 벌어진다", () => {
    // 12 이웃 전부 거의 같은 방향 → 단계마다 4개씩 겹친다. 밀어내기 뒤 원 위 간격 ≥ EGO_MIN_GAP, 평균 방향은 유지(대칭).
    for (const dir of [0, Math.PI - 0.001]) { // 두 번째는 ±π 경계를 걸친다
      const pos = posOf({ c: { x: 0, y: 0 } });
      const list = Array.from({ length: 12 }, (_, i) => {
        const id = `n${String(i).padStart(2, "0")}`;
        const a = dir + (i % 2 === 0 ? 1 : -1) * i * 0.0002;
        pos.set(id, { x: Math.cos(a) * 100, y: Math.sin(a) * 100 });
        return nb(id, 12 - i);
      });
      const out = egoLayout("c", list, pos, box);
      for (let stage = 0; stage < EGO_RINGS; stage++) {
        const R = EGO_RING_STEP * (stage + 1);
        const ring = list.slice(stage * 4, stage * 4 + 4).map((x) => rel(out.get(x.id)!));
        for (const p of ring) expect(p.d).toBeCloseTo(R, 1);
        for (let i = 0; i < ring.length; i++)
          for (let j = i + 1; j < ring.length; j++) expect(angDiff(ring[i].a, ring[j].a) * R).toBeGreaterThanOrEqual(EGO_MIN_GAP - 0.05);
        const mean = Math.atan2(ring.reduce((s, p) => s + Math.sin(p.a), 0), ring.reduce((s, p) => s + Math.cos(p.a), 0));
        expect(angDiff(mean, dir)).toBeLessThan(0.01);
      }
    }
    // 원 하나에 다 못 들어가면 균등 분배(간격 = 2π/n)
    const many = Array.from({ length: 90 }, (_, i) => nb(`m${String(i).padStart(2, "0")}`, 1));
    const crowd = egoLayout("c", many, posOf({ c: { x: 0, y: 0 } }), box);
    const inner = many.slice(0, 30).map((x) => rel(crowd.get(x.id)!).a).sort((a, b) => a - b);
    for (let i = 1; i < inner.length; i++) expect(inner[i] - inner[i - 1]).toBeGreaterThanOrEqual(TAU / 30 - 1e-3);
  });

  it("좌표 없는 이웃은 황금각", () => {
    // 3 이웃 → 각자 다른 단계라 밀어내기 없음. 각 = 순위 × 황금각.
    const norm = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const noPos = egoLayout("c", [nb("a", 3), nb("b", 2), nb("x", 1)], posOf({ c: { x: 0, y: 0 }, x: { x: 0, y: 10 } }), box);
    expect(rel(noPos.get("a")!).a).toBeCloseTo(0, 3);
    expect(rel(noPos.get("b")!).a).toBeCloseTo(norm(GOLDEN), 3);
    expect(rel(noPos.get("x")!).a).toBeCloseTo(Math.PI / 2, 3); // 좌표 있는 이웃은 원래 방향
    // 중심 좌표가 없으면 전부 황금각
    const noCenter = egoLayout("c", [nb("a", 3), nb("b", 2), nb("x", 1)], posOf({ x: { x: 0, y: 10 } }), box);
    expect(rel(noCenter.get("x")!).a).toBeCloseTo(norm(2 * GOLDEN), 3);
    expect(noCenter.get("c")).toEqual({ x: 100, y: 50 });
    // 이웃 0 → 중심만
    expect([...egoLayout("c", [], new Map(), box).entries()]).toEqual([["c", { x: 100, y: 50 }]]);
  });

  it("egoNeighbors 양방향 합산·정렬", () => {
    const e = (kind: EntityEdge["kind"], source: string, target: string, weight: number, shown: boolean): EntityEdge => ({
      source, target, kind, count: 1, weight, norm: 1, shown, evidence: [],
    });
    const edges = [
      e("cite", "a", "b", 1, true),
      e("cite", "b", "a", 0.5, false), // 숨은 선도 센다
      e("move", "a", "c", 2, true),
      e("cite", "d", "a", 1.5, false),
      e("cite", "d", "e", 9, true), // a에 안 닿음
      e("cite", "a", "a", 7, true), // 자기 자신 제외
    ];
    expect(egoNeighbors(edges, "a")).toEqual([
      { id: "c", weight: 2 }, { id: "b", weight: 1.5 }, { id: "d", weight: 1.5 },
    ]);
    expect(egoNeighbors(edges, "zz")).toEqual([]);
  });

  it("결정론", () => {
    const pos = posOf({ c: { x: 10, y: 20 } });
    const list = Array.from({ length: 9 }, (_, i) => {
      pos.set(`n${i}`, { x: 10 + (i % 3), y: 30 + (i % 2) });
      return nb(`n${i}`, i % 4);
    });
    const a = egoLayout("c", list, pos, box);
    const b = egoLayout("c", [...list].reverse(), pos, box);
    expect(Object.fromEntries(b)).toEqual(Object.fromEntries(a));
    expect([...egoLayout("c", list, pos, box).entries()]).toEqual([...a.entries()]);
    for (const p of a.values()) {
      expect(Math.round(p.x * 100) / 100).toBe(p.x); // 0.01 반올림
      expect(Math.round(p.y * 100) / 100).toBe(p.y);
    }
  });
});
