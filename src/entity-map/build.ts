/**
 * 엔티티 지도 조립(엔티티 지도 스펙 §2 build · §3 · 골격 Task 4). **순수 함수**라 DB·네트워크·Math.random을 쓰지 않는다.
 * 호출자는 load.ts이고 요청당 1회 부른다.
 *
 * 순서(골격 Task 4):
 * 접기 → 엔티티별 논문 집합 → 문턱 → "그 외" → 노드 통계 → memberOf → 엣지(인용 + 공저|이동) → 정규화 → 표시 선택
 * → 두 배치·껍질 → 응답 선 자르기(pruneForPayload) → 연도 → 논문 사전.
 * 노드 통계 중 selfCites·inLoad·outLoad만 인용 엣지 계산 뒤에 채운다(값의 원천이 citationEdges다).
 * 서재 인용 citedBy와 카드 `서재 안에서 오간 인용` citeRelations는 선과 따로 citers(확정 인용 전부 — 하중·명목)에서 센다
 * (citations/library-cited-by.ts 한 셈 — 2026-11-26).
 *
 * 규칙:
 * - 접기는 문턱보다 먼저다. parentId(= 계열 맨 위 — load가 family.ts topOf로 채운다, 접는 규칙은 family.ts 한 벌)가 entities에 있으면
 *   그리로 치환하고, 없으면 자기 자신이다. 맨 위라 한 단계면 된다. 편수는 접은 뒤 중복 제거한 논문 수(계열 distinct — 두 자식에 걸린
 *   논문 1편)이고, 산하를 접어 받은 노드는 자기 링크 수(directPapers)를 함께 싣는다(카드 "계열 전체 N편 · 직접 M편").
 *   이동은 같은 규칙으로 from·to를 치환한다. 둘이 같아지면 이동이 아니다(movement.ts fold "family"와 같은 이동). 선의 사람 수는
 *   moveEdges가 쌍마다 서로 다른 저자로 센다.
 * - 분모 allCount는 문턱과 무관하다. 기관 렌즈에서는 접은 뒤 중복 제거한 그 논문의 기관 수이고,
 *   저자 렌즈에서는 authorCountOf.get(paperId) ?? 멤버십 저자 수다.
 *   그래서 인용 분수 계수·공저 1/(k−1)·fractional(Σ 1/allCount)이 같은 k를 쓴다.
 * - 정규화와 표시 선택은 종류별로 따로 한다(인용 한 벌, 공저 한 벌). 종류가 다르면 가중치 척도가 다르다.
 *   이동은 moveEdges의 norm 1·shown true를 그대로 쓴다. 끝점이 노드가 아닌 이동은 버린다(엣지는 노드끼리만).
 * - 껍질은 저자 렌즈에만 있다. 관계(force) 좌표 위에 그리고, 보이는 멤버가 HULL_MIN_MEMBERS 이상인 hullGroup만 만든다.
 *   힘 배치의 자석도 같은 그룹만 받는다.
 * - 연도 범위·히스토그램은 input.papers 전체 기준이다(노드 밖 논문 포함). 연도가 하나도 없으면 0~0이다.
 * - 힘 배치는 후보 선 전부를 스프링으로 쓰고, 응답에는 그 뒤 pruneForPayload로 자른 선(shown ∪ 노드당 상위
 *   HOVER_EDGES_PER_NODE ∪ 이동)만 싣는다. inLoad·outLoad·selfCites는 자르기 전 전체 값이다.
 * - 논문 사전은 노드 paperIds와 (자른 뒤) 엣지 근거 논문의 합집합이다(클라 슬라이더 재계산·카드 목록 재료).
 *   anchorIdx = 그 논문 1순위 앵커의 anchors 위치 인덱스(null = 잔여) — 클라가 범위 안 논문만으로 색을 다시 센다(E9).
 * - 결정론: 노드는 편수 desc → slug asc → id asc 순이다. 논문 목록은 연도 asc(null 뒤) → id 순이다.
 *   인용·공저·이동 입력과 최종 엣지는 id 코드유닛 순으로 정렬한다.
 */
import { nodeRadius } from "@/graph/force-config";
import { anchorShareBy } from "@/anchors/distribution";
import { citationEdges, coauthorEdges, moveEdges, normalize, pruneForPayload, selectShown, type PaperMembers } from "./edges";
import { citersByCited, libraryCitedBy, libraryCitesBetween } from "@/citations/library-cited-by";
import { cmpStr } from "@/lib/cmp";
import { forceLayout } from "./force-layout";
import { hullPath } from "./hull";
import { timeLayout } from "./time-layout";
import type { EntityEdge, EntityMap, EntityNode, Lens, XY } from "./types";
import { AUTHOR_MIN_PAPERS, CITE_RELATIONS_PER_NODE, HULL_MIN_MEMBERS, INST_MIN_PAPERS } from "./vocab";

export type BuildInput = {
  lens: Lens; collapseParents: boolean; minPapers?: number;                    // minPapers 없으면 렌즈 기본(INST/AUTHOR_MIN_PAPERS)
  papers: { id: string; slug: string; title: string; year: number | null; anchorId: string | null }[];
  anchors: { id: string; name: string; hue: string }[];                           // position 순
  entities: { id: string; slug: string; name: string; parentId: string | null; hullGroup: string | null }[]; // 흡수 기관 제외
  memberships: { paperId: string; entityId: string }[];                            // paper_institutions 또는 paper_authors
  authorCountOf?: Map<string, number>;                                            // 저자 렌즈: 논문별 전체 저자 수
  cites: { citing: string; cited: string }[];                                     // load·auto/approved
  citers: { citing: string; cited: string }[];                                    // 확정 인용 전부(하중·명목) — 서재 인용(citedBy) 재료 · 선은 만들지 않는다
  moves?: { authorSlug: string; authorName: string; fromId: string; toId: string; year: string | null; papers: (string | null)[] }[]; // 기관 렌즈
  hullNames?: Map<string, string>;                                                // 저자 렌즈: 기관 id → 이름
};

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  let s = map.get(key);
  if (!s) { s = new Set(); map.set(key, s); }
  s.add(value);
}

/** 정렬된 연도 배열의 중앙값. 짝수 개면 가운데 둘의 평균이고, 비었으면 null이다. */
function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 배치 결과에서 노드 좌표를 꺼낸다. 배치 모듈은 받은 노드 전부에 좌표를 줘야 하므로, 없으면 계약 위반으로 크게 실패시킨다. */
function pick(pos: Map<string, XY>, id: string, what: string): XY {
  const p = pos.get(id);
  if (!p) throw new Error(`${what} 배치에 노드 ${id}가 없다`);
  return p;
}

export function buildEntityMap(input: BuildInput): EntityMap {
  const { lens } = input;
  const minPapers = input.minPapers ?? (lens === "institution" ? INST_MIN_PAPERS : AUTHOR_MIN_PAPERS);
  const paperById = new Map(input.papers.map((p) => [p.id, p] as const));
  const entityById = new Map(input.entities.map((e) => [e.id, e] as const));

  // ① 접기 — 계열 맨 위(parentId)가 목록에 있으면 그리로, 없으면 자기 자신(흡수 기관은 load가 이미 뺐다)
  const top = (id: string): string => {
    if (!input.collapseParents) return id;
    const parent = entityById.get(id)?.parentId;
    return parent != null && entityById.has(parent) ? parent : id;
  };
  // 산하를 접어 받는 노드(접기 켜짐) — 카드가 계열 전체와 자기 링크를 함께 보인다
  const foldedInto = new Set(input.entities.map((e) => top(e.id)).filter((t, i) => t !== input.entities[i].id));

  // ② 엔티티별 논문 집합(중복 제거 — 접은 뒤라 계열 distinct)과 그 역(논문별 엔티티) · 접기 전 자기 링크(directOf)
  const papersOf = new Map<string, Set<string>>();
  const entitiesOf = new Map<string, Set<string>>();
  const directOf = new Map<string, Set<string>>();
  for (const m of input.memberships) {
    if (!paperById.has(m.paperId) || !entityById.has(m.entityId)) continue;
    const e = top(m.entityId);
    addTo(papersOf, e, m.paperId);
    addTo(entitiesOf, m.paperId, e);
    addTo(directOf, m.entityId, m.paperId);
  }

  // ③ 문턱 · ④ 그 외 — 편수 desc → slug asc → id asc
  const ranked = [...papersOf.entries()]
    .map(([id, set]) => ({ id, n: set.size, slug: entityById.get(id)!.slug }))
    .sort((a, b) => b.n - a.n || cmpStr(a.slug, b.slug) || cmpStr(a.id, b.id));
  const kept = ranked.filter((r) => r.n >= minPapers);
  const rest = ranked.filter((r) => r.n < minPapers);
  const nodeSet = new Set(kept.map((r) => r.id));
  const others = {
    count: rest.length,
    list: rest
      .map((r) => ({ name: entityById.get(r.id)!.name, slug: entityById.get(r.id)!.slug, papers: r.n }))
      .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name) || cmpStr(a.slug, b.slug)), // 전부(상한 없음) — 편수 desc → 이름 asc
  };

  // 분모 k(문턱 무관) — 기관: 접은 뒤 중복 제거한 기관 수 · 저자: authorCountOf ?? 멤버십 수
  const denomOf = (paperId: string): number => {
    const k = entitiesOf.get(paperId)?.size ?? 0;
    return lens === "author" ? input.authorCountOf?.get(paperId) ?? k : k;
  };

  // ⑤ 노드 통계(selfCites·inLoad·outLoad는 ⑦ 뒤에 채운다)
  const byYearThenId = (a: string, b: string): number => {
    const ya = paperById.get(a)!.year;
    const yb = paperById.get(b)!.year;
    if (ya !== yb) {
      if (ya == null) return 1;
      if (yb == null) return -1;
      return ya - yb;
    }
    return cmpStr(a, b);
  };
  const anchorIdx = new Map(input.anchors.map((a, i) => [a.id, i] as const));
  const anchorIds = input.anchors.map((a) => a.id);
  // 서재 인용 재료 — 서재 논문끼리의 확정 인용(하중·명목). 서재 밖 논문은 세지 않는다.
  const libraryCites = input.citers.filter((c) => paperById.has(c.citing) && paperById.has(c.cited));
  const citersOf = citersByCited(libraryCites);
  const baseNodes = kept.map(({ id }) => {
    const e = entityById.get(id)!;
    const paperIds = [...papersOf.get(id)!].sort(byYearThenId);
    const years = paperIds.flatMap((p) => {
      const y = paperById.get(p)!.year;
      return y == null ? [] : [y];
    }).sort((a, b) => a - b);
    let fractional = 0;
    for (const p of paperIds) fractional += 1 / Math.max(1, denomOf(p));
    // 앵커 분포 — 목록 레일(/benchmarks·/authors·/institutions·/venues)과 한 벌(anchors/distribution.ts)
    const { share: anchorShare, dominant } = anchorShareBy(paperIds, anchorIds, (p) => paperById.get(p)!.anchorId);
    return {
      id, kind: lens, slug: e.slug, name: e.name,
      papers: paperIds.length, ...(foldedInto.has(id) ? { directPapers: directOf.get(id)?.size ?? 0 } : {}), fractional, paperIds, years,
      citedBy: libraryCitedBy(paperIds, citersOf),
      medianYear: median(years),
      span: years.length === 0 ? null : ([years[0], years[years.length - 1]] as [number, number]),
      anchorShare, dominant,
      parentId: e.parentId, hullGroup: e.hullGroup,
    };
  });

  // ⑥ memberOf — allCount = 분모 k(문턱 무관) · nodes = 접은 뒤 엔티티 중 노드
  const memberOf = new Map<string, PaperMembers>();
  for (const pid of [...entitiesOf.keys()].sort(cmpStr)) {
    const nodes = [...entitiesOf.get(pid)!].sort(cmpStr).filter((id) => nodeSet.has(id));
    memberOf.set(pid, { allCount: denomOf(pid), nodes });
  }
  // ⑥′ 카드 `서재 안에서 오간 인용` — 노드끼리, citedBy와 같은 재료(확정 인용 전부)에서 상대마다 인용한 논문 수 · 많은 순 → 이름 → 나가는 쪽 먼저(→ id)
  const relations = libraryCitesBetween(
    libraryCites,
    new Map([...memberOf].map(([pid, m]) => [pid, m.nodes] as const)),
    new Map(baseNodes.map((n) => [n.id, new Set(n.paperIds)] as const)),
  );
  const nameOf = (id: string) => entityById.get(id)?.name ?? "";
  const citeRelationsOf = (id: string) => (relations.get(id) ?? [])
    .sort((a, b) => b.papers - a.papers || cmpStr(nameOf(a.id), nameOf(b.id)) || Number(b.out) - Number(a.out) || cmpStr(a.id, b.id))
    .slice(0, CITE_RELATIONS_PER_NODE);

  // ⑦ 엣지 — 인용(양쪽 논문이 재료일 때만, 중복 제거·정렬) + 공저(저자) | 이동(기관)
  const citeByKey = new Map<string, { citing: string; cited: string }>();
  for (const c of input.cites) {
    if (!memberOf.has(c.citing) || !memberOf.has(c.cited)) continue;
    citeByKey.set(`${c.citing}>${c.cited}`, { citing: c.citing, cited: c.cited });
  }
  const cites = [...citeByKey.values()].sort((a, b) => cmpStr(a.citing, b.citing) || cmpStr(a.cited, b.cited));
  const cite = citationEdges(cites, memberOf);

  // ⑧ 정규화 · ⑨ 표시 선택 — 종류별
  const citeEdges = selectShown(normalize(cite.edges), kept.length);
  let otherEdges: EntityEdge[];
  if (lens === "author") {
    const co = coauthorEdges([...memberOf.entries()].map(([paperId, m]) => ({ paperId, allCount: m.allCount, nodeAuthorIds: m.nodes })));
    otherEdges = selectShown(normalize(co), kept.length);
  } else {
    const moves = (input.moves ?? [])
      .map((m) => ({ authorSlug: m.authorSlug, authorName: m.authorName, fromId: top(m.fromId), toId: top(m.toId), year: m.year, papers: m.papers }))
      .filter((m) => m.fromId !== m.toId && nodeSet.has(m.fromId) && nodeSet.has(m.toId))
      .sort((a, b) => cmpStr(a.fromId, b.fromId) || cmpStr(a.toId, b.toId) || cmpStr(a.authorSlug, b.authorSlug) || cmpStr(a.year ?? "", b.year ?? ""))
      .map((m) => ({ authorSlug: m.authorSlug, authorName: m.authorName, fromId: m.fromId, toId: m.toId, papers: m.papers.filter((p) => p === null || paperById.has(p)) }));
    otherEdges = moveEdges(moves);
  }
  const edges = [...citeEdges, ...otherEdges]
    .sort((a, b) => cmpStr(a.kind, b.kind) || cmpStr(a.source, b.source) || cmpStr(a.target, b.target));

  const nodes: EntityNode[] = baseNodes.map((n) => ({
    ...n,
    selfCites: cite.selfCites.get(n.id) ?? 0,
    inLoad: cite.inLoad.get(n.id) ?? 0,
    outLoad: cite.outLoad.get(n.id) ?? 0,
    citeRelations: citeRelationsOf(n.id),
  }));
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const));

  // ⑪ 연도(전체 논문 기준) — 배치의 시간축이 이 범위로 고정된다
  const allYears = input.papers.flatMap((p) => (p.year == null ? [] : [p.year]));
  const histogram: Record<number, number> = {};
  for (const y of allYears) histogram[y] = (histogram[y] ?? 0) + 1;
  const years = allYears.length === 0
    ? { min: 0, max: 0, histogram }
    : { min: allYears.reduce((a, b) => Math.min(a, b)), max: allYears.reduce((a, b) => Math.max(a, b)), histogram };

  // ⑩ 두 배치·껍질 — 자석 그룹 = 저자 렌즈의 hullGroup 중 보이는 멤버 ≥ HULL_MIN_MEMBERS
  const grouped = new Map<string, string[]>();
  if (lens === "author") {
    for (const n of nodes) {
      if (n.hullGroup == null) continue;
      const arr = grouped.get(n.hullGroup) ?? [];
      arr.push(n.id);
      grouped.set(n.hullGroup, arr);
    }
  }
  const groups = new Map(
    [...grouped.entries()]
      .filter(([, members]) => members.length >= HULL_MIN_MEMBERS)
      .sort((a, b) => b[1].length - a[1].length || cmpStr(a[0], b[0])),
  );
  const timePos = timeLayout(nodes, { min: years.min, max: years.max }, input.anchors.length);
  const forcePos = forceLayout(nodes, edges, groups);
  const hulls = [...groups.entries()].map(([group, members]) => ({
    group,
    name: input.hullNames?.get(group) ?? group,
    members,
    path: hullPath(members.map((id) => {
      const p = pick(forcePos, id, "force");
      return { x: p.x, y: p.y, r: nodeRadius(nodeById.get(id)!.papers) };
    })),
  }));

  // ⑩′ 응답 선 자르기 — 배치(스프링 = 후보 전부)가 끝난 뒤. 논문 사전·응답은 자른 선만 본다.
  const payloadEdges = pruneForPayload(edges);

  // ⑫ 논문 사전 — 노드 논문 ∪ 근거 논문
  const used = new Set<string>();
  for (const n of nodes) for (const p of n.paperIds) used.add(p);
  for (const e of payloadEdges) {
    for (const ev of e.evidence) {
      if ("citing" in ev) { used.add(ev.citing); used.add(ev.cited); }
      else if (ev.paper != null) used.add(ev.paper); // 이동 근거 null = 현재 소속(논문 없음)
    }
  }
  const papers: EntityMap["papers"] = {};
  for (const id of [...used].sort(cmpStr)) {
    const p = paperById.get(id);
    if (p) papers[id] = { title: p.title, year: p.year, slug: p.slug, anchorIdx: p.anchorId == null ? null : anchorIdx.get(p.anchorId) ?? null };
  }

  return {
    lens,
    collapsed: input.collapseParents,
    nodes,
    edges: payloadEdges,
    others,
    years,
    anchors: input.anchors,
    papers,
    layouts: {
      time: Object.fromEntries(nodes.map((n) => [n.id, pick(timePos, n.id, "time")])),
      force: Object.fromEntries(nodes.map((n) => [n.id, pick(forcePos, n.id, "force")])),
    },
    hulls,
  };
}
