/**
 * 엔티티 지도 순수 클라 헬퍼(엔티티 지도 스펙 §4 · 골격 Task 6). canvas·fetch·DOM 없이 규칙만 본다(anchor-ui.test.ts 관례).
 * 다루는 규칙: 라벨 격자(E14) · 전환 타이밍(E15) · 사다리꼴 선(E13) · 비율 링(E11) · 히트 · 연도 범위 재계산(E9) · URL · 빈 상태.
 */
import { describe, it, expect } from "vitest";
import {
  EDGE_ALPHA_BASE, EDGE_W_MAX, EDGE_W_MAX_DIM, EDGE_W_MIN, EGO_MIN_GAP, EGO_RINGS, EGO_RING_STEP, HULL_LABEL_HALO_W,
  LABEL_DIM_INK, LABEL_FONT_PX, LABEL_GRID_PX, LABEL_HALO_ALPHA, LABEL_HALO_W, LABEL_MAX_PX, LABEL_MIN_R, LABEL_TOP_SHARE,
  MIN_VIEWPORT, REF_VIEWPORT, T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX,
} from "@/entity-map/vocab";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";
import {
  TRANSITION_TOTAL, dominantOf, easeInOut, edgeKey, edgeWidth, egoLayout, egoNeighbors, ellipsizePx, emptyState, entityUrl, hitTest,
  labelSet, neighborsOf, parseEntityUrl, rangeStats, ringArcs, taperedQuad, topLabelIds, transitionAt, type ScreenNode,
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
