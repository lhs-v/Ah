/**
 * buildEntityMap(엔티티 지도 스펙 §2 build · 골격 Task 4). 손으로 짠 작은 입력으로 조립 계약을 핀한다.
 * 다루는 것: 누가 노드가 되나, 접기가 무엇을 합치고 무엇을 지우나, 노드 통계, 동봉물(두 배치·논문 사전·히스토그램), 결정론.
 * 엣지 가중치의 세부(분수 계수·정규화·선택)는 edges.test.ts가 본다. 좌표의 세부는 time-layout·force-layout·hull 테스트가 본다.
 */
import { describe, it, expect } from "vitest";
import { buildEntityMap, type BuildInput } from "@/entity-map/build";
import { AUTHOR_MIN_PAPERS, CITE_RELATIONS_PER_NODE, HULL_MIN_MEMBERS, INST_MIN_PAPERS, MAP_H, MAP_W } from "@/entity-map/vocab";
import { PEOPLE_TOP_N } from "@/graph/people-lens";
import { ANCHOR_HUES } from "@/anchors/palette";
import { AUTHOR_ENTITY_MIN_PAPERS } from "@/db/schema";
import type { EntityMap } from "@/entity-map/types";

type P = BuildInput["papers"][number];
type E = BuildInput["entities"][number];
const paper = (id: string, year: number | null = 2020, anchorId: string | null = null): P => ({ id, slug: id, title: `T-${id}`, year, anchorId });
const ent = (id: string, over: Partial<E> = {}): E => ({ id, slug: id, name: `N-${id}`, parentId: null, hullGroup: null, ...over });
const mem = (paperId: string, ...entityIds: string[]) => entityIds.map((entityId) => ({ paperId, entityId }));
const input = (over: Partial<BuildInput>): BuildInput => ({
  lens: "institution", collapseParents: true, papers: [], anchors: [], entities: [], memberships: [], cites: [], citers: [], ...over,
});
const node = (m: EntityMap, id: string) => {
  const n = m.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`node ${id} 없음`);
  return n;
};
const ids = (m: EntityMap) => m.nodes.map((n) => n.id);
const pairs = (m: EntityMap, kind: "cite" | "move" | "coauthor") => m.edges.filter((e) => e.kind === kind).map((e) => [e.source, e.target]);

const SMALL = ["c", "d", "x1", "x2", "x3", "x4", "x5"];
/** a 3편 · b 2편 · SMALL 각 1편 · zero 0편 → 기관 문턱 2에서 노드 a·b, 그 외 7(0편은 세지 않는다). */
function thresholdWorld(over: Partial<BuildInput> = {}): BuildInput {
  return input({
    papers: ["p1", "p2", "p3", ...SMALL.map((s) => `q-${s}`)].map((id) => paper(id)),
    entities: [ent("a"), ent("b"), ...SMALL.map((s) => ent(s)), ent("zero")],
    memberships: [...mem("p1", "a", "b"), ...mem("p2", "a", "b"), ...mem("p3", "a"), ...SMALL.flatMap((s) => mem(`q-${s}`, s))],
    ...over,
  });
}

/** g ← gd(자식) · o. 인용 p2→p1(gd→g) · p3→p2(o→gd). 이동 gd→g(x) · o→gd(y). */
function collapseWorld(collapseParents: boolean): BuildInput {
  return input({
    collapseParents,
    papers: ["p1", "p2", "p3", "p4", "p5"].map((id, i) => paper(id, 2019 + i, i % 2 === 0 ? "A0" : "A1")),
    anchors: [{ id: "A0", name: "Zero", hue: ANCHOR_HUES[0] }, { id: "A1", name: "One", hue: ANCHOR_HUES[1] }],
    entities: [ent("g"), ent("gd", { parentId: "g" }), ent("o")],
    memberships: [...mem("p1", "g"), ...mem("p2", "gd"), ...mem("p3", "o"), ...mem("p4", "o"), ...mem("p5", "gd")],
    cites: [{ citing: "p2", cited: "p1" }, { citing: "p3", cited: "p2" }],
    moves: [
      { authorSlug: "x", authorName: "X", fromId: "gd", toId: "g", year: "2019", papers: ["p1"] },
      { authorSlug: "y", authorName: "Y", fromId: "o", toId: "gd", year: "2021", papers: ["p2"] },
    ],
  });
}

describe("buildEntityMap", () => {
  it("문턱과 그 외 — 문턱 이상만 노드(편수 desc → slug asc) · 미달은 count와 전체 목록(편수 desc → 이름 asc, 상한 없음) · 0편 엔티티는 어디에도 없다", () => {
    expect(INST_MIN_PAPERS).toBe(2);
    const m = buildEntityMap(thresholdWorld());
    expect(ids(m)).toEqual(["a", "b"]);
    expect(m.others.count).toBe(SMALL.length);
    expect(m.others.list).toEqual(SMALL.map((s) => ({ name: `N-${s}`, slug: s, papers: 1 }))); // 7개 전부 — 상한 없음
    expect(node(m, "a").papers).toBe(3);
    expect(node(m, "a").paperIds).toEqual(["p1", "p2", "p3"]);
  });

  it("접기 합산·같은 상위끼리 인용 소멸·이동 소멸 — 접으면 자식 편수가 상위로 합쳐지고 gd→g 인용은 selfCites, gd→g 이동은 사라진다", () => {
    const on = buildEntityMap(collapseWorld(true));
    expect(on.collapsed).toBe(true);
    expect(ids(on)).toEqual(["g", "o"]);
    expect(node(on, "g").papers).toBe(3);
    expect(node(on, "g").paperIds).toEqual(["p1", "p2", "p5"]);
    expect(node(on, "g").selfCites).toBe(1);
    expect(on.edges.every((e) => e.source !== e.target)).toBe(true);
    expect(pairs(on, "cite")).toEqual([["o", "g"]]);
    expect(on.edges.find((e) => e.kind === "cite")!.evidence).toEqual([{ citing: "p3", cited: "p2" }]);
    expect(pairs(on, "move")).toEqual([["o", "g"]]);
    expect(on.edges.find((e) => e.kind === "move")!.evidence).toEqual([{ paper: "p2", authorSlug: "y", authorName: "Y" }]);

    // 산하를 접어 받은 노드는 자기 링크 수를 함께 싣는다(카드 "계열 전체 3편 · 직접 1편" — family.ts와 같은 두 수) · 접지 않은 노드는 없다
    expect(node(on, "g").directPapers).toBe(1);
    expect(node(on, "o").directPapers).toBeUndefined();

    const off = buildEntityMap(collapseWorld(false));
    expect(off.collapsed).toBe(false);
    expect(node(off, "gd").directPapers).toBeUndefined();
    expect(ids(off)).toEqual(["gd", "o"]);          // g는 1편 — 그 외
    expect(off.others).toEqual({ count: 1, list: [{ name: "N-g", slug: "g", papers: 1 }] });
    expect(node(off, "gd").parentId).toBe("g");
    expect(pairs(off, "cite")).toEqual([["o", "gd"]]); // p2→p1은 g가 노드가 아니라 선이 없다
    expect(pairs(off, "move")).toEqual([["o", "gd"]]); // gd→g는 끝점이 노드가 아니라 버린다
  });

  // 서재 인용 = 그 논문들을 인용한 서재 논문 수(citations/library-cited-by.ts 한 정의 — 2026-11-26: 사람 보기만 옛 저자 쌍 합계 inLoad였다).
  it("서재 인용(citedBy) — citers(확정 인용 전부)에서 · 인용한 논문 하나는 한 번 · 자기 논문(접으면 계열)끼리는 빼고 · 서재 밖 논문은 세지 않는다 · 선은 만들지 않는다", () => {
    const citers = [
      { citing: "p3", cited: "p1" },                                   // o → g
      { citing: "p4", cited: "p1" }, { citing: "p4", cited: "p2" },    // o의 p4가 g 계열 둘을 인용 — 한 번
      { citing: "p2", cited: "p1" },                                   // gd → g — 접으면 자기 논문
      { citing: "p1", cited: "p3" },                                   // g → o
      { citing: "p4", cited: "p3" },                                   // o → o — 자기 논문
      { citing: "ext", cited: "p3" },                                  // 서재 밖 논문
    ];
    const on = buildEntityMap({ ...collapseWorld(true), citers });
    expect([node(on, "g").citedBy, node(on, "o").citedBy]).toEqual([2, 1]); // g ← p3·p4 · o ← p1
    expect(node(on, "g").inLoad).toBe(buildEntityMap(collapseWorld(true)).nodes.find((n) => n.id === "g")!.inLoad); // 옛 선 합계는 그대로
    expect(pairs(on, "cite")).toEqual(pairs(buildEntityMap(collapseWorld(true)), "cite"));                          // citers는 선이 아니다
    const off = buildEntityMap({ ...collapseWorld(false), citers });
    expect([node(off, "gd").citedBy, node(off, "o").citedBy]).toEqual([1, 1]); // gd(p2·p5) ← p4 · o ← p1
  });

  // 카드 `서재 안에서 오간 인용` = 상대마다 인용한 논문 수(11-26 — 전엔 하중 선의 논문 쌍 수를 "N편"이라 적었다: Meta → Google 59편, 인용한 Meta 논문 17편).
  it("오간 인용(citeRelations) — 상대마다 인용한 논문 수 · citers(명목 포함)에서 · 자기 논문 제외 · 많은 순 → 이름 → 나가는 쪽 먼저 · 상위 CITE_RELATIONS_PER_NODE", () => {
    const citers = [
      { citing: "p3", cited: "p1" }, { citing: "p4", cited: "p1" }, { citing: "p4", cited: "p2" }, // o의 p3·p4가 g 계열을 인용 — 2편(쌍은 3)
      { citing: "p2", cited: "p1" },                                                               // gd → g — 접으면 자기 논문
      { citing: "p1", cited: "p3" },                                                               // g의 p1이 o를 인용
      { citing: "p4", cited: "p3" },                                                               // o → o
    ];
    const on = buildEntityMap({ ...collapseWorld(true), citers });
    expect(node(on, "g").citeRelations).toEqual([{ id: "o", out: false, papers: 2 }, { id: "o", out: true, papers: 1 }]);
    expect(node(on, "o").citeRelations).toEqual([{ id: "g", out: true, papers: 2 }, { id: "g", out: false, papers: 1 }]);

    // 상대 일곱(각 1편이 x를 인용) + x가 e1을 인용 — 같은 편수면 이름 순, 같은 상대면 나가는 쪽 먼저, 상위만
    const seven = ["e1", "e2", "e3", "e4", "e5", "e6", "e7"];
    const many = buildEntityMap(input({
      minPapers: 1,
      papers: ["px", ...seven.map((e) => `q-${e}`)].map((id) => paper(id)),
      entities: [ent("x"), ...seven.map((e) => ent(e))],
      memberships: [...mem("px", "x"), ...seven.flatMap((e) => mem(`q-${e}`, e))],
      citers: [...seven.map((e) => ({ citing: `q-${e}`, cited: "px" })), { citing: "px", cited: "q-e1" }],
    }));
    expect(node(many, "x").citeRelations.map((r) => `${r.out ? "→" : "←"}${r.id}`)).toEqual(["→e1", "←e1", "←e2", "←e3", "←e4"]);
    expect(CITE_RELATIONS_PER_NODE).toBe(PEOPLE_TOP_N); // 카드가 보이는 상위 수와 같다(사본 — 순수 모듈끼리 import 0 규율)
  });

  // 사람 보기 = 계열 distinct(11-16: Google 50 — /institutions 접기의 59와 갈렸던 수가 같은 규칙으로 섰다).
  it("두 자식에 걸린 논문은 계열에서 1편 · 같은 사람이 같은 쌍을 두 번 옮겨도 이동 선의 사람 수는 1", () => {
    const m = buildEntityMap(input({
      papers: ["p1", "p2", "p3", "p4", "p5"].map((id) => paper(id)),
      entities: [ent("g"), ent("c1", { parentId: "g" }), ent("c2", { parentId: "g" }), ent("o")],
      memberships: [...mem("p1", "c1", "c2"), ...mem("p2", "c1"), ...mem("p3", "g"), ...mem("p4", "o"), ...mem("p5", "o")],
      moves: [
        { authorSlug: "kim", authorName: "Kim", fromId: "o", toId: "c1", year: "2020", papers: ["p1"] },
        { authorSlug: "kim", authorName: "Kim", fromId: "c1", toId: "o", year: "2021", papers: ["p4"] },
        { authorSlug: "kim", authorName: "Kim", fromId: "o", toId: "c2", year: "2022", papers: ["p1"] }, // 접으면 다시 o → g
        { authorSlug: "lee", authorName: "Lee", fromId: "o", toId: "g", year: "2022", papers: [null] },
      ],
    }));
    expect(node(m, "g").papers).toBe(3); // p1·p2·p3 — 자식 편수를 더하면 1 + 2 + 1 = 4
    expect(node(m, "g").directPapers).toBe(1);
    expect(m.edges.filter((e) => e.kind === "move").map((e) => [e.source, e.target, e.count])).toEqual([["g", "o", 1], ["o", "g", 2]]); // o → g: kim·lee
  });

  it("hullGroup·hulls(3명 미만 없음) — 저자 렌즈에서 보이는 멤버가 HULL_MIN_MEMBERS 이상인 그룹만 껍질 · 이름은 hullNames · 기관 렌즈는 껍질 없음", () => {
    expect(HULL_MIN_MEMBERS).toBe(3);
    const world = input({
      lens: "author", minPapers: 1,
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [
        ent("a1", { hullGroup: "i1" }), ent("a2", { hullGroup: "i1" }), ent("a3", { hullGroup: "i1" }),
        ent("a4", { hullGroup: "i2" }), ent("a5", { hullGroup: "i2" }), ent("a6"),
      ],
      memberships: [...mem("p1", "a1", "a2", "a3"), ...mem("p2", "a4", "a5"), ...mem("p3", "a1", "a4", "a6")],
      hullNames: new Map([["i1", "Inst One"], ["i2", "Inst Two"]]),
    });
    const m = buildEntityMap(world);
    expect(node(m, "a4").hullGroup).toBe("i2");
    expect(node(m, "a6").hullGroup).toBeNull();
    expect(m.hulls.map((h) => [h.group, h.name, [...h.members].sort()])).toEqual([["i1", "Inst One", ["a1", "a2", "a3"]]]);
    expect(m.hulls[0].path.length).toBeGreaterThanOrEqual(3);
    expect(buildEntityMap({ ...world, lens: "institution" }).hulls).toEqual([]);
  });

  it("median·span·anchorShare·dominant — 짝수 개는 가운데 둘의 평균 · 연도 없음은 null · 잔여만이면 [] · 동률은 앞 position", () => {
    const anchors = [{ id: "A0", name: "Zero", hue: ANCHOR_HUES[0] }, { id: "A1", name: "One", hue: ANCHOR_HUES[1] }];
    const m = buildEntityMap(input({
      anchors,
      papers: [
        paper("p1", 2019, "A0"), paper("p2", 2021, "A1"), paper("p3", 2022, "A1"),
        paper("p4", 2020), paper("p5", 2023),
        paper("p6", null, "A0"), paper("p7", null, "A0"),
        paper("p8", 2020, "A0"), paper("p9", 2020, "A1"),
      ],
      entities: [ent("a"), ent("b"), ent("c"), ent("d")],
      memberships: [
        ...mem("p1", "a"), ...mem("p2", "a"), ...mem("p3", "a"),
        ...mem("p4", "b"), ...mem("p5", "b"),
        ...mem("p6", "c"), ...mem("p7", "c"),
        ...mem("p8", "d"), ...mem("p9", "d"),
      ],
    }));
    const a = node(m, "a");
    expect(a.years).toEqual([2019, 2021, 2022]);
    expect(a.medianYear).toBe(2021);
    expect(a.span).toEqual([2019, 2022]);
    expect(a.anchorShare[0]).toBeCloseTo(1 / 3);
    expect(a.anchorShare[1]).toBeCloseTo(2 / 3);
    expect(a.dominant).toBe(1);
    const b = node(m, "b");
    expect(b.medianYear).toBe(2021.5);
    expect(b.span).toEqual([2020, 2023]);
    expect(b.anchorShare).toEqual([]);
    expect(b.dominant).toBeNull();
    const c = node(m, "c");
    expect([c.medianYear, c.span, c.years]).toEqual([null, null, []]);
    expect(c.anchorShare).toEqual([1, 0]);
    expect(c.dominant).toBe(0);
    expect(node(m, "d").anchorShare).toEqual([0.5, 0.5]);
    expect(node(m, "d").dominant).toBe(0);
    // 논문 사전의 anchorIdx = anchors 위치 인덱스 · 앵커 없음은 null(클라 범위 색 재계산 재료 — E9)
    expect([m.papers.p1.anchorIdx, m.papers.p2.anchorIdx, m.papers.p4.anchorIdx]).toEqual([0, 1, null]);
  });

  it("fractional = Σ 1/allCount — 분모는 논문의 전체 엔티티 수(문턱 미달 포함) · 저자 렌즈는 authorCountOf(공저 가중도 같은 k)", () => {
    const inst = buildEntityMap(input({
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [ent("a"), ent("b"), ent("c")],
      memberships: [...mem("p1", "a", "b", "c"), ...mem("p2", "a"), ...mem("p3", "b")],
    }));
    expect(ids(inst)).toEqual(["a", "b"]);            // c는 1편 — 노드가 아니지만 p1의 몫 1/3을 가져간다
    expect(node(inst, "a").fractional).toBeCloseTo(1 / 3 + 1);
    expect(node(inst, "b").fractional).toBeCloseTo(1 / 3 + 1);

    const auth = buildEntityMap(input({
      lens: "author", minPapers: 1,
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [ent("x"), ent("y")],
      memberships: [...mem("p1", "x", "y"), ...mem("p2", "x", "y"), ...mem("p3", "x")],
      authorCountOf: new Map([["p1", 4], ["p2", 2]]),  // p1은 저자 4명 중 둘만 멤버십으로 왔다 · p3은 없으면 멤버십 수
    }));
    expect(node(auth, "x").fractional).toBeCloseTo(1 / 4 + 1 / 2 + 1);
    expect(node(auth, "y").fractional).toBeCloseTo(1 / 4 + 1 / 2);
    const co = auth.edges.filter((e) => e.kind === "coauthor");
    expect(co).toHaveLength(1);
    expect([co[0].source, co[0].target].sort()).toEqual(["x", "y"]);
    expect(co[0].weight).toBeCloseTo(1 / 3 + 1);      // p1: 1/(4−1) · p2: 1/(2−1)
    expect(co[0].count).toBe(2);
  });

  it("두 배치 동봉·papers 사전·histogram — 좌표는 노드마다 상자 안 · 사전은 노드 논문과 근거 논문만 · 히스토그램·범위는 전체 논문", () => {
    const base = thresholdWorld();
    const m = buildEntityMap({ ...base, papers: [...base.papers, paper("p9", 2015), paper("p10", null)] });
    for (const kind of ["time", "force"] as const) {
      expect(Object.keys(m.layouts[kind]).sort()).toEqual(ids(m).slice().sort());
      for (const p of Object.values(m.layouts[kind])) {
        expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(MAP_W);
        expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(MAP_H);
      }
    }
    expect(m.papers.p1).toEqual({ title: "T-p1", year: 2020, slug: "p1", anchorIdx: null });
    expect(Object.keys(m.papers).sort()).toEqual(["p1", "p2", "p3"]);   // q-*·p9·p10은 노드도 근거도 아니다
    expect(m.years).toEqual({ min: 2015, max: 2020, histogram: { 2015: 1, 2020: 3 + SMALL.length } });
    expect(m.anchors).toEqual([]);
    expect(m.lens).toBe("institution");
  });

  it("minPapers 덮어쓰기 — 넘기면 렌즈 기본 문턱 대신 쓴다 · 저자 렌즈 기본은 AUTHOR_MIN_PAPERS", () => {
    expect(ids(buildEntityMap(thresholdWorld({ minPapers: 1 })))).toEqual(["a", "b", ...SMALL]);
    expect(ids(buildEntityMap(thresholdWorld({ minPapers: 3 })))).toEqual(["a"]);
    expect(AUTHOR_MIN_PAPERS).toBe(3);
    expect(AUTHOR_MIN_PAPERS).toBe(AUTHOR_ENTITY_MIN_PAPERS); // 같은 뜻의 사본(vocab import 0 규율) — 기관 문턱(2 vs 3)은 뜻이 달라 핀하지 않는다
    const author = buildEntityMap(thresholdWorld({ lens: "author" }));
    expect(ids(author)).toEqual(["a"]);
    expect(author.nodes[0].kind).toBe("author");
  });

  it("빈 입력 안전 — 노드·엣지·껍질 0 · 연도 범위 0~0", () => {
    const m = buildEntityMap(input({}));
    expect(m).toMatchObject({ nodes: [], edges: [], hulls: [], others: { count: 0, list: [] }, years: { min: 0, max: 0, histogram: {} }, papers: {} });
    expect(m.layouts).toEqual({ time: {}, force: {} });
  });

  it("결정론(두 번 같은 결과·입력 순서를 뒤집어도 같은 결과)", () => {
    const w = collapseWorld(true);
    const once = JSON.stringify(buildEntityMap(w));
    expect(JSON.stringify(buildEntityMap(w))).toBe(once);
    const reversed: BuildInput = {
      ...w,
      papers: [...w.papers].reverse(), entities: [...w.entities].reverse(), memberships: [...w.memberships].reverse(),
      cites: [...w.cites].reverse(), moves: [...(w.moves ?? [])].reverse(),
    };
    expect(JSON.stringify(buildEntityMap(reversed))).toBe(once);
  });
});
