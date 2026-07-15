import { sql, eq, inArray } from "drizzle-orm";
import { papers, edges, paperReception, wikiPages, wikiLinks, citations, paperTasks, tasks, areas, paperRepos, paperArtifacts, highlights, paperReferences, paperMethods, methods } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";
import { laneOfFields, OTHER_LANE, type Lane } from "./lanes";
import { slugify } from "@/wiki/slug";
import { orderedPair } from "./edges";
import { normalizeOrg } from "./map-stats";

export const CONCEPT_MIN_PAPERS = 3; // 유령 개념(슬러그 드리프트) 필터 — 실측 29개 승격 (스펙 §4)

export type G2Node = {
  id: string; // 논문 uuid, "concept:{slug}", 또는 "stub:{arxivId}"
  kind: "paper" | "concept" | "stub";
  title: string;
  alias: string;
  lane: Lane;
  t: number | null; // 연+월 연속 스케일 x값. 개념·무날짜는 null(자유 배치)
  isMilestone: boolean;
  degree: number;
  reception: number;
  org: string | null;
  createdAtMs: number; // 신생 글로우(lastVisit 대비) 판정용
  citationCount: number | null; // §2.1 실제 인용수(S2). null=미수확. nodeRadiusByCitations 소비.
  influentialCitationCount: number | null; // §2.1 영향력 인용수(S2). null=미수확. 발광 스케일 소비.
  // E-2 §1.9 확장 필드 ──────────────────────────────────────────────────────
  primaryTaskSlug: string | null;   // CWC primary task slug
  areaName: string | null;          // CWC area 이름 (섹터 배치)
  trendingScore: number | null;     // CWC trending score (혜성 판정)
  isStub: boolean;                  // 스텁(미보유) 노드 여부
  orgs: string[];                   // 정규화된 소속 기관 목록 (orgs 폴백 체인)
  repoKeys: string[];               // "owner/name" 상위 3 (스타순)
  hasOfficialRepo: boolean;         // 공식 레포 보유 여부
  officialRepoStars: number;        // 대표 공식 레포 스타 수 (위성 반경 스케일, E-2 Task 8). 없으면 0.
  artifactKinds: string[];          // HF 아티팩트 종류 목록
  highlightCount: number;           // 논문에 달린 하이라이트 수
  methodSlugs: string[];            // CWC 메서드 slug 목록 (concept 모드 허브 배치, E-2 Task 9)
};
// cites: source=신논문(방향 도출, 동월은 directed=false) / concept: 논문→개념 / semantic·wiki: 무방향
// stub: 코퍼스 밖 스텁으로의 간선 (E-2 §1.9)
export type G2Link = {
  source: string;
  target: string;
  type: "cites" | "concept" | "semantic" | "wiki" | "stub";
  weight: number;
  directed: boolean;
  tier?: "load" | "nominal"; // cites 전용 (§3.3 — 상시 잉크 필터의 술어)
  grade?: number;            // 하중 신호 수 1~3 (§3.3 — 3등급 잉크)
};
export type Graph2 = { nodes: G2Node[]; links: G2Link[] };

export const monthValue = (pub: string | null): number | null => {
  if (!pub || !/^\d{4}/.test(pub)) return null;
  const year = parseInt(pub.slice(0, 4), 10);
  const month = /^\d{4}-(\d{2})/.test(pub) ? parseInt(pub.slice(5, 7), 10) : 6; // 연도만 있으면 연중
  return year + (month - 0.5) / 12;
};

export async function loadGraph2(db: Db): Promise<Graph2> {
  const [
    paperRows,
    edgeRows,
    receptionRows,
    pages,
    links,
    citationRows,
    paperTaskRows,
    taskRows,
    areaRows,
    repoRows,
    artifactRows,
    highlightRows,
    referenceRows,
    methodRows,
  ] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        fields: papers.fields,
        publicationDate: papers.publicationDate,
        isMilestone: papers.isMilestone,
        org: papers.org,
        createdAt: papers.createdAt,
        citationCount: papers.citationCount,
        influentialCitationCount: papers.influentialCitationCount,
        trendingScore: papers.trendingScore,
        organizations: papers.organizations,
        arxivId: papers.arxivId,
        s2Id: papers.s2Id,
        cwcSuccessors: papers.cwcSuccessors,
        cwcPredecessors: papers.cwcPredecessors,
      })
      .from(papers),
    db.select().from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
    db.select({ slug: wikiPages.slug, paperId: wikiPages.paperId }).from(wikiPages).where(eq(wikiPages.type, "paper")),
    db.select().from(wikiLinks),
    db.select().from(citations).where(inArray(citations.status, ["auto", "approved"])),
    db.select().from(paperTasks),
    db.select().from(tasks),
    db.select().from(areas),
    db.select({
      paperId: paperRepos.paperId,
      owner: paperRepos.owner,
      name: paperRepos.name,
      stars: paperRepos.stars,
      isOfficial: paperRepos.isOfficial,
      trendingScore: paperRepos.trendingScore,
    }).from(paperRepos),
    db.select({
      paperId: paperArtifacts.paperId,
      kind: paperArtifacts.kind,
    }).from(paperArtifacts),
    db.select({
      paperId: highlights.paperId,
    }).from(highlights),
    db.select({
      paperId: paperReferences.paperId,
      citedS2Id: paperReferences.citedS2Id,
      citedArxivId: paperReferences.citedArxivId,
      citedTitle: paperReferences.citedTitle,
      citedYear: paperReferences.citedYear,
    }).from(paperReferences),
    db.select({
      paperId: paperMethods.paperId,
      slug: methods.slug,
    }).from(paperMethods).innerJoin(methods, eq(paperMethods.methodId, methods.id)),
  ]);

  // tierMap 키 = orderedPair 정규화(무방향). citations는 방향쌍이지만 edges 대응은 쌍당 1행이라 안전.
  const tierMap = new Map(
    citationRows.map((r) => [orderedPair(r.citingId, r.citedId).join("|"), r]),
  );

  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }

  // ── E-2 §1.9 확장 데이터 맵 ──

  // 코퍼스 ID 세트 (스텁 필터링용)
  const corpusS2Ids = new Set(paperRows.map((p) => p.s2Id).filter((x): x is string => x != null));
  const corpusArxivIds = new Set(paperRows.map((p) => p.arxivId).filter((x): x is string => x != null));

  // area 이름 맵
  const areaNameByCwcId = new Map(areaRows.map((a) => [a.cwcId, a.name]));
  const taskById = new Map(taskRows.map((t) => [t.id, t]));

  // primaryTask 슬러그·area맵
  const primaryTaskSlugByPaper = new Map<string, string>();
  const primaryAreaNameByPaper = new Map<string, string>();
  for (const pt of paperTaskRows) {
    if (!pt.isPrimary) continue;
    const task = taskById.get(pt.taskId);
    if (!task) continue;
    primaryTaskSlugByPaper.set(pt.paperId, task.slug);
    if (task.areaCwcId) {
      const areaName = areaNameByCwcId.get(task.areaCwcId);
      if (areaName) primaryAreaNameByPaper.set(pt.paperId, areaName);
    }
  }

  // 레포 맵 (스타순 상위 3, owner/name)
  const reposByPaper = new Map<string, { owner: string | null; name: string | null; stars: number; isOfficial: boolean; trendingScore: number | null }[]>();
  for (const r of repoRows) {
    const arr = reposByPaper.get(r.paperId) ?? [];
    arr.push({ owner: r.owner, name: r.name, stars: r.stars ?? 0, isOfficial: r.isOfficial, trendingScore: r.trendingScore ?? null });
    reposByPaper.set(r.paperId, arr);
  }

  // 아티팩트 종류 맵
  const artifactKindsByPaper = new Map<string, Set<string>>();
  for (const a of artifactRows) {
    if (!a.kind) continue;
    const s = artifactKindsByPaper.get(a.paperId) ?? new Set<string>();
    s.add(a.kind);
    artifactKindsByPaper.set(a.paperId, s);
  }

  // 하이라이트 카운트 맵
  const highlightCountByPaper = new Map<string, number>();
  for (const h of highlightRows) {
    highlightCountByPaper.set(h.paperId, (highlightCountByPaper.get(h.paperId) ?? 0) + 1);
  }

  // 메서드 slug 맵 (concept 모드 허브 배치)
  const methodSlugsByPaper = new Map<string, string[]>();
  for (const r of methodRows) {
    if (!r.slug) continue;
    const arr = methodSlugsByPaper.get(r.paperId) ?? [];
    arr.push(r.slug);
    methodSlugsByPaper.set(r.paperId, arr);
  }

  // paper 페이지 → 논문 매핑 + 개념 승격 집계 (서로 다른 논문 수 기준, slugify로 드리프트 재정규화)
  const pageToPaper = new Map(pages.filter((p) => p.paperId).map((p) => [p.slug, p.paperId!] as const));
  const conceptPapers = new Map<string, Set<string>>();
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    if (!paperId) continue;
    const concept = slugify(l.toSlug);
    if (!concept) continue; // 빈/정크 slug 방어 — 상류(parseWikiLinks) 불변식에 기대지 않고 자체 방어
    const set = conceptPapers.get(concept) ?? new Set<string>();
    set.add(paperId);
    conceptPapers.set(concept, set);
  }
  const promoted = [...conceptPapers.entries()].filter(([, s]) => s.size >= CONCEPT_MIN_PAPERS);

  // 논문 레인 1패스: fields 기반
  const paperLane = new Map<string, Lane | null>();
  for (const p of paperRows) paperLane.set(p.id, laneOfFields(p.fields ?? []));

  // 개념 레인 = 연결 논문(fields 보유) 다수결
  const conceptLane = new Map<string, Lane>();
  for (const [concept, ids] of promoted) {
    const counts = new Map<Lane, number>();
    for (const id of ids) {
      const lane = paperLane.get(id);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    conceptLane.set(concept, best?.[0] ?? OTHER_LANE);
  }

  // 2패스: fields 없는 논문 레인 추정
  // [A] semantic 이웃 다수결 (§2.1 이탈 승인):
  //   fieldsOfStudy는 'Computer Science' 수준으로 조야(실측) — 저장·표시 전용, 레인은 semantic 이웃 다수결(§2.1 이탈 승인)
  //   edgeRows(type==="semantic")에서 해당 논문의 이웃을 weight 내림차순 상위 5 선정.
  //   이웃들의 paperLane(1패스 결과, null 제외) 최빈값 — 동률이면 해당 레인 이웃 weight 합이 큰 쪽.
  // [B] 개념 다수결 — wiki 동결(D-2c까지) 중이라 항상 공집합이지만 로직 보존(D-2c가 채운다).
  // [C] null → OTHER_LANE 폴백 (노드 조립 단계에서 처리).

  // semantic 이웃 인덱스 구축: paperId → [{neighborId, weight}]
  const semanticNeighbors = new Map<string, { neighborId: string; weight: number }[]>();
  for (const e of edgeRows) {
    if (e.type !== "semantic") continue;
    // edges는 무방향(srcId·dstId 중 어느 쪽이 X든 이웃은 반대편)
    const addNeighbor = (paperId: string, neighborId: string) => {
      const arr = semanticNeighbors.get(paperId) ?? [];
      arr.push({ neighborId, weight: e.weight });
      semanticNeighbors.set(paperId, arr);
    };
    addNeighbor(e.srcId, e.dstId);
    addNeighbor(e.dstId, e.srcId);
  }

  // [A] semantic 이웃 다수결
  for (const p of paperRows) {
    if (paperLane.get(p.id)) continue; // 1패스에서 이미 결정
    const neighbors = (semanticNeighbors.get(p.id) ?? [])
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 5); // weight 내림차순 상위 5
    if (neighbors.length === 0) continue;

    const counts = new Map<Lane, number>();
    const weightSums = new Map<Lane, number>();
    for (const { neighborId, weight } of neighbors) {
      const lane = paperLane.get(neighborId);
      if (!lane) continue; // 1패스 null 이웃은 제외
      counts.set(lane, (counts.get(lane) ?? 0) + 1);
      weightSums.set(lane, (weightSums.get(lane) ?? 0) + weight);
    }
    if (counts.size === 0) continue;

    // 최빈값 선택, 동률이면 weight 합 큰 쪽
    const best = [...counts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1]; // 빈도 내림차순
      return (weightSums.get(b[0]) ?? 0) - (weightSums.get(a[0]) ?? 0); // 동률 → weight 합
    })[0];
    paperLane.set(p.id, best?.[0] ?? null);
  }

  // [B] 개념 다수결 — D-2c까지 잔존(wiki 동결 중이라 항상 공집합이지만 삭제 금지)
  const promotedSet = new Set(promoted.map(([c]) => c));
  const paperConcepts = new Map<string, string[]>();
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    if (!paperId) continue;
    const concept = slugify(l.toSlug);
    if (!concept) continue; // 빈/정크 slug 방어 — 상류(parseWikiLinks) 불변식에 기대지 않고 자체 방어
    if (!promotedSet.has(concept)) continue;
    const arr = paperConcepts.get(paperId) ?? [];
    arr.push(concept);
    paperConcepts.set(paperId, arr);
  }
  for (const p of paperRows) {
    if (paperLane.get(p.id)) continue;
    const counts = new Map<Lane, number>();
    for (const c of paperConcepts.get(p.id) ?? []) {
      const lane = conceptLane.get(c);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    paperLane.set(p.id, best?.[0] ?? null);
  }

  const tMap = new Map(paperRows.map((p) => [p.id, monthValue(p.publicationDate)] as const));

  // orgs 폴백 체인 헬퍼
  // ① papers.organizations가 비지 않으면 이름 필드 추출
  // ② 비면 paperAuthors.affiliation 사용 (이번에는 로드 미포함 — affiliations는 Task 9에서 actor 모드용)
  //    현재 단계에서는 org(기존 단일 필드)를 normalizeOrg로 정규화해 반환
  function extractOrgs(p: { organizations: unknown; org: string | null }): string[] {
    const orgsRaw = p.organizations;
    if (Array.isArray(orgsRaw) && orgsRaw.length > 0) {
      // organizations가 있으면 name 필드 추출 (방어: name ?? title ?? String(항목))
      return orgsRaw
        .map((item: unknown) => {
          if (item && typeof item === "object") {
            const o = item as Record<string, unknown>;
            const raw = (o.name ?? o.title ?? String(item)) as string;
            return normalizeOrg(raw);
          }
          return normalizeOrg(String(item));
        })
        .filter((s) => s.length > 0);
    }
    // ② 폴백: 기존 org 필드
    if (p.org) return [normalizeOrg(p.org)];
    return [];
  }

  const nodes: G2Node[] = [
    ...paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      const allRepos = (reposByPaper.get(p.id) ?? []).sort((a, b) => b.stars - a.stars);
      const repos = allRepos.slice(0, 3);
      // 대표 공식 레포 스타 수(위성 반경): 공식 레포 중 최대 스타. 공식 없으면 0.
      // hasOfficialRepo·officialRepoStars 둘 다 allRepos 기준 — 상위 3 자르기 전 전체에서 판정(리뷰 M-1 통일).
      const officialRepoStars = allRepos.filter((r) => r.isOfficial).reduce((m, r) => Math.max(m, r.stars), 0);
      // 혜성 점수 폴백: papers.trendingScore가 양수면 그것, 아니면 레포들의 max(trending_score) 사용.
      // 실측: papers.trendingScore는 전부 0/null이나 paper_repos.trending_score에 188행 실데이터(max 2.02) 존재.
      const repoMaxTrending = allRepos.reduce<number | null>((m, r) => {
        if (r.trendingScore != null && r.trendingScore > 0) return m == null ? r.trendingScore : Math.max(m, r.trendingScore);
        return m;
      }, null);
      const trendingScore = (p.trendingScore != null && p.trendingScore > 0) ? p.trendingScore : repoMaxTrending;
      return {
        id: p.id,
        kind: "paper" as const,
        title,
        alias: nodeAlias(title),
        lane: paperLane.get(p.id) ?? OTHER_LANE,
        t: tMap.get(p.id) ?? null,
        isMilestone: p.isMilestone,
        degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0,
        org: p.org,
        createdAtMs: p.createdAt.getTime(),
        citationCount: p.citationCount ?? null,
        influentialCitationCount: p.influentialCitationCount ?? null,
        // E-2 확장 필드
        primaryTaskSlug: primaryTaskSlugByPaper.get(p.id) ?? null,
        areaName: primaryAreaNameByPaper.get(p.id) ?? null,
        trendingScore,
        isStub: false,
        orgs: extractOrgs(p),
        repoKeys: repos
          .filter((r) => r.owner && r.name)
          .map((r) => `${r.owner}/${r.name}`),
        hasOfficialRepo: allRepos.some((r) => r.isOfficial),
        officialRepoStars,
        artifactKinds: [...(artifactKindsByPaper.get(p.id) ?? [])],
        highlightCount: highlightCountByPaper.get(p.id) ?? 0,
        methodSlugs: methodSlugsByPaper.get(p.id) ?? [],
      };
    }),
    ...promoted.map(([concept, ids]) => ({
      id: `concept:${concept}`,
      kind: "concept" as const,
      title: concept,
      alias: concept,
      lane: conceptLane.get(concept) ?? OTHER_LANE,
      t: null,
      isMilestone: false,
      degree: ids.size,
      reception: 0,
      org: null,
      createdAtMs: 0,
      citationCount: null,
      influentialCitationCount: null,
      // E-2 확장 필드 (개념 노드 기본값)
      primaryTaskSlug: null,
      areaName: null,
      trendingScore: null,
      isStub: false,
      orgs: [],
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      highlightCount: 0,
      methodSlugs: [],
    })),
  ];

  // ── 스텁 노드 주입 (E-2 §1.9) ──
  // 스텁 출처 1: gaps 상위 12 (citedArxivId 보유만)
  const gapMap = new Map<
    string,
    { citedTitle: string | null; citedArxivId: string | null; pids: Set<string> }
  >();
  for (const r of referenceRows) {
    const s2InCorpus = r.citedS2Id != null && corpusS2Ids.has(r.citedS2Id);
    const arxivInCorpus = r.citedArxivId != null && corpusArxivIds.has(r.citedArxivId);
    if (s2InCorpus || arxivInCorpus) continue;
    if (!r.citedArxivId) continue; // arxiv_id 없는 것은 스텁 노드 불가
    const key = r.citedArxivId;
    if (!gapMap.has(key)) {
      gapMap.set(key, { citedTitle: r.citedTitle, citedArxivId: r.citedArxivId, pids: new Set() });
    }
    const entry = gapMap.get(key)!;
    entry.pids.add(r.paperId);
    if (entry.citedTitle == null && r.citedTitle != null) entry.citedTitle = r.citedTitle;
  }
  const gapStubs = Array.from(gapMap.values())
    .sort((a, b) => b.pids.size - a.pids.size)
    .slice(0, 12);

  // 스텁 출처 2: cwcSuccessors/cwcPredecessors 중 arXiv ID 보유·코퍼스 밖
  const succPredStubArxivIds = new Set<string>();
  for (const p of paperRows) {
    for (const list of [p.cwcSuccessors, p.cwcPredecessors]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const o = item as Record<string, unknown>;
        const arxivId = typeof o.arxiv_id === "string" ? o.arxiv_id : null;
        if (!arxivId) continue;
        if (corpusArxivIds.has(arxivId)) continue; // 코퍼스 내 → 제외
        succPredStubArxivIds.add(arxivId);
      }
    }
  }

  // 스텁 노드 제작 — arxivId 기반 중복 제거
  const stubArxivIdsSeen = new Set<string>(gapStubs.map((g) => g.citedArxivId!));

  // 스텁 노드를 연결할 실물 논문 맵 구축 (arxivId → paperId 역방향)
  // (paperReferences.citedArxivId 매칭으로 간선 생성)
  const referencingByArxiv = new Map<string, Set<string>>();
  for (const r of referenceRows) {
    if (!r.citedArxivId) continue;
    const s = referencingByArxiv.get(r.citedArxivId) ?? new Set();
    s.add(r.paperId);
    referencingByArxiv.set(r.citedArxivId, s);
  }

  const stubNodes: G2Node[] = [];
  const stubLinks: G2Link[] = [];

  for (const gap of gapStubs) {
    const arxivId = gap.citedArxivId!;
    const stubId = `stub:${arxivId}`;
    stubNodes.push({
      id: stubId,
      kind: "stub",
      title: gap.citedTitle ?? arxivId,
      alias: gap.citedTitle ? nodeAlias(gap.citedTitle) : arxivId,
      lane: OTHER_LANE,
      t: null,
      isMilestone: false,
      degree: gap.pids.size,
      reception: 0,
      org: null,
      createdAtMs: 0,
      citationCount: null,
      influentialCitationCount: null,
      primaryTaskSlug: null,
      areaName: null,
      trendingScore: null,
      isStub: true,
      orgs: [],
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      highlightCount: 0,
      methodSlugs: [],
    });
    // 간선: 인용 논문 → 스텁 (kind "stub")
    for (const pid of gap.pids) {
      stubLinks.push({ source: pid, target: stubId, type: "stub", weight: 1, directed: true });
    }
  }

  // succ/pred 스텁 (gaps 이미 포함된 것 제외)
  for (const arxivId of succPredStubArxivIds) {
    if (stubArxivIdsSeen.has(arxivId)) continue; // 이미 gaps에서 처리됨
    stubArxivIdsSeen.add(arxivId);
    const stubId = `stub:${arxivId}`;
    const referencingPapers = referencingByArxiv.get(arxivId) ?? new Set<string>();
    stubNodes.push({
      id: stubId,
      kind: "stub",
      title: arxivId,
      alias: arxivId,
      lane: OTHER_LANE,
      t: null,
      isMilestone: false,
      degree: referencingPapers.size,
      reception: 0,
      org: null,
      createdAtMs: 0,
      citationCount: null,
      influentialCitationCount: null,
      primaryTaskSlug: null,
      areaName: null,
      trendingScore: null,
      isStub: true,
      orgs: [],
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      highlightCount: 0,
      methodSlugs: [],
    });
    for (const pid of referencingPapers) {
      stubLinks.push({ source: pid, target: stubId, type: "stub", weight: 1, directed: true });
    }
  }

  const linksOut: G2Link[] = [];
  for (const e of edgeRows) {
    if (e.type === "citation") {
      const ts = tMap.get(e.srcId);
      const td = tMap.get(e.dstId);
      const meta = tierMap.get(orderedPair(e.srcId, e.dstId).join("|"));
      // 인용 방향 = 신→구 (동월·무날짜는 방향 미상 — 오표시 방지, 스펙 §12)
      if (ts != null && td != null && ts !== td) {
        const [src, dst] = ts > td ? [e.srcId, e.dstId] : [e.dstId, e.srcId];
        linksOut.push({ source: src, target: dst, type: "cites", weight: e.weight, directed: true, tier: meta?.tier ?? "nominal", grade: meta?.grade ?? 0 });
      } else {
        linksOut.push({ source: e.srcId, target: e.dstId, type: "cites", weight: e.weight, directed: false, tier: meta?.tier ?? "nominal", grade: meta?.grade ?? 0 });
      }
    } else {
      linksOut.push({ source: e.srcId, target: e.dstId, type: e.type as "semantic" | "wiki", weight: e.weight, directed: false });
    }
  }
  for (const [concept, ids] of promoted) {
    for (const id of ids) {
      linksOut.push({ source: id, target: `concept:${concept}`, type: "concept", weight: 1, directed: false });
    }
  }

  return {
    nodes: [...nodes, ...stubNodes],
    links: [...linksOut, ...stubLinks],
  };
}
