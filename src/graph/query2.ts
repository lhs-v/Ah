import { sql, eq, asc, inArray } from "drizzle-orm";
import { papers, edges, paperReception, wikiPages, wikiLinks, citations, paperTasks, tasks, areas, paperRepos, paperArtifacts, highlights, paperReferences, paperMethods, methods, myAreas, taskAreaMap, repoStats, venues, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";
import { slugify } from "@/wiki/slug";
import { orderedPair } from "./edges";
import { normalizeOrg } from "./map-stats";
// E-3 §1.10: lane 철거 — 노드의 상위 그룹·색은 내 Area(myAreas)가 든다. 태스크 없음/미매핑=misc.
//   MISC_AREA는 my-areas.ts(팔레트 소유자)의 단일 원천 — map-stats 도넛도 같은 상수를 먹는다(G-1).
import { MISC_AREA } from "@/classify/my-areas";

export const CONCEPT_MIN_PAPERS = 3; // 유령 개념(슬러그 드리프트) 필터 — 실측 29개 승격 (스펙 §4)

export type G2Node = {
  id: string; // 논문 uuid, "concept:{slug}", 또는 "stub:{arxivId}"
  kind: "paper" | "concept" | "stub";
  title: string;
  alias: string;
  // E-3 §1.10: 내 Area(myAreas) — 노드가 색·상위 그룹을 들고 온다. 서버에서 primary task→taskAreaMap→myAreas 조인.
  //   태스크 없음/미매핑/개념/스텁 = misc(회색) 기본.
  myAreaSlug: string;   // 내 Area slug (예: lm·vision·misc)
  myAreaName: string;   // 내 Area 표시명 (섹터 라벨·검색)
  myAreaHue: string;    // 내 Area 색(#rrggbb) — 계보·비계보 공통 노드 채움색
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
  trendingScore: number | null;     // 스타/시간(혜성 판정) — gh 직접 측정 우선·CWC 폴백(07-17i)
  trendingSource: "gh" | "cwc" | null; // 위 값의 출처(카드 🔥 표기)
  isStub: boolean;                  // 스텁(미보유) 노드 여부
  orgs: string[];                   // 정규화된 소속 기관 목록 (orgs 폴백 체인)
  firstAuthorName: string | null; // 제1저자명(paperAuthors.position=0) — 카드 메타 줄
  authorCount: number;            // 총 저자 수
  repoKeys: string[];               // "owner/name" 상위 3 (스타순)
  hasOfficialRepo: boolean;         // 공식 레포 보유 여부
  officialRepoStars: number;        // 대표 공식 레포 스타 수 (위성 반경 스케일, E-2 Task 8). 없으면 0.
  artifactKinds: string[];          // HF 아티팩트 종류 목록
  hfModelUrl: string | null;        // 대표 HF 모델 링크(카드 자원 줄, 07-17f) — 없으면 null
  hfModelId: string | null;         // 대표 HF 모델 id(예: openai/whisper-large-v3 — 카드 표기, 07-17g)
  hfModelCount: number;             // HF 모델 총 개수("외 N" 표기)
  hfDatasetUrl: string | null;      // 대표 HF 데이터셋 링크 — 없으면 null
  hfDatasetId: string | null;       // 대표 HF 데이터셋 id
  hfDatasetCount: number;           // HF 데이터셋 총 개수
  highlightCount: number;           // 논문에 달린 하이라이트 수
  methodSlugs: string[];            // CWC 메서드 slug 목록 (concept 모드 허브 배치, E-2 Task 9)
  // F-1 §6.6 지도 멤버십: 'active'(지도 실물)·'shelved'(렌더 제외 — 좌하단 도크 대기)·'pending_entry'(미입장·미렌더).
  //   graph3-client가 active만 레이아웃·렌더. 스텁·개념 노드는 논문이 아니므로 'active'.
  mapStatus: "active" | "shelved" | "pending_entry";
  // §9 venue 렌즈(07-18): 정본 슬러그·약칭 — ?venue= 스포트라이트·표시용. null=미게재/비논문.
  venueSlug: string | null;
  venueShort: string | null;
};
// cites: source=인용자(신)→피인용(구) — citations 방향쌍 고유·항상 directed(07-18 단일 원천화,
// 동월 쌍은 build 시간 게이트가 원천 배제) / concept: 논문→개념 / semantic·wiki: 무방향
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
    myAreaRows,
    taskAreaRows,
    repoRows,
    artifactRows,
    highlightRows,
    referenceRows,
    methodRows,
    repoStatRows,
    venueRows,
    paperAuthorRows,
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
        mapStatus: papers.mapStatus,
        venueId: papers.venueId,
      })
      // F-1 §6.6: query2는 전량 전달(mapStatus 실어서) — 도크(shelved 목록)·통계 대비. 렌더·히트·레이아웃
      //   필터(active만)는 graph3-client 몫. pending_entry는 클라 렌더 필터에서 자연 제외(active 아님).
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
    db.select().from(myAreas),
    db.select().from(taskAreaMap),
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
      hfId: paperArtifacts.hfId,
      url: paperArtifacts.url,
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
    // GitHub 직접 측정(07-17i): repoKey→스타/시간 — 혜성 1순위 원천.
    db.select({ repoKey: repoStats.repoKey, starsPerHour: repoStats.starsPerHour }).from(repoStats),
    // §9 venue 렌즈(07-18): 정본 약칭·슬러그 — 노드에 실어 ?venue= 스포트라이트가 소비.
    db.select({ id: venues.id, slug: venues.slug, shortName: venues.shortName }).from(venues),
    // Task 2: 저자 조인 — 논문별 제1저자명(position 0)·총 저자 수. 카드 메타 줄 원천.
    db
      .select({ paperId: paperAuthors.paperId, name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
      .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position)),
  ]);
  // 측정값 존재 = 0이어도 유효(조용한 레포가 CWC 낡은 양수로 혜성 유지되는 것 방지). 음수는 0으로 클램프.
  const ghVelocityByKey = new Map(
    repoStatRows.filter((r) => r.starsPerHour != null).map((r) => [r.repoKey, Math.max(0, r.starsPerHour!)] as const),
  );
  const venueById = new Map(venueRows.map((v) => [v.id, v] as const));

  // (구 tierMap은 07-18 단일 원천화로 폐지 — cites 링크가 citationRows에서 직접 생성돼 조인 불요.)

  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  // degree = 인용(citations 직접 — 07-18 단일 원천화 후속: edges에서 citation이 빠져 라벨
  // "연결 N"·반지름 폴백이 축소되던 리뷰 발견) + semantic·wiki(edges 잔여 2종).
  const degreeMap = new Map<string, number>();
  for (const r of citationRows) {
    degreeMap.set(r.citingId, (degreeMap.get(r.citingId) ?? 0) + 1);
    degreeMap.set(r.citedId, (degreeMap.get(r.citedId) ?? 0) + 1);
  }
  for (const e of edgeRows) {
    // (W1-E22: 구 "citation 잔존 캐시" 방어 가드 제거 — enum에서 citation 자체가 사라짐)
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

  // E-3 §1.10: 내 Area 조인 맵 — taskId → myArea. (taskAreaMap → myAreas)
  const myAreaById = new Map(myAreaRows.map((a) => [a.id, a]));
  const myAreaByTaskId = new Map<string, typeof myAreas.$inferSelect>();
  for (const tam of taskAreaRows) {
    const area = myAreaById.get(tam.myAreaId);
    if (area) myAreaByTaskId.set(tam.taskId, area);
  }

  // primaryTask 슬러그·CWC area맵(참조용) + 내 Area(색·상위 그룹). 태스크 없음/미매핑=misc.
  const primaryTaskSlugByPaper = new Map<string, string>();
  const primaryAreaNameByPaper = new Map<string, string>();
  const myAreaByPaper = new Map<string, { slug: string; name: string; hue: string }>();
  for (const pt of paperTaskRows) {
    if (!pt.isPrimary) continue;
    const task = taskById.get(pt.taskId);
    if (!task) continue;
    primaryTaskSlugByPaper.set(pt.paperId, task.slug);
    if (task.areaCwcId) {
      const areaName = areaNameByCwcId.get(task.areaCwcId);
      if (areaName) primaryAreaNameByPaper.set(pt.paperId, areaName);
    }
    // 내 Area: primary task가 taskAreaMap에 있으면 그 area, 없으면(미매핑) misc 폴백(노드 조립에서 처리).
    const ma = myAreaByTaskId.get(pt.taskId);
    if (ma) myAreaByPaper.set(pt.paperId, { slug: ma.slug, name: ma.name, hue: ma.hue });
  }

  // 레포 맵 (스타순 상위 3, owner/name)
  const reposByPaper = new Map<string, { owner: string | null; name: string | null; stars: number; isOfficial: boolean; trendingScore: number | null }[]>();
  for (const r of repoRows) {
    const arr = reposByPaper.get(r.paperId) ?? [];
    arr.push({ owner: r.owner, name: r.name, stars: r.stars ?? 0, isOfficial: r.isOfficial, trendingScore: r.trendingScore ?? null });
    reposByPaper.set(r.paperId, arr);
  }

  // 아티팩트 종류 맵 + 대표(카드 자원 줄, 07-17g — 종류별 첫 항목의 id·url + 총 개수 "외 N").
  const artifactKindsByPaper = new Map<string, Set<string>>();
  type HfRep = { id: string | null; url: string | null; count: number };
  const hfByPaper = new Map<string, { model: HfRep; dataset: HfRep }>();
  for (const a of artifactRows) {
    if (!a.kind) continue;
    const s = artifactKindsByPaper.get(a.paperId) ?? new Set<string>();
    s.add(a.kind);
    artifactKindsByPaper.set(a.paperId, s);
    if (a.kind === "model" || a.kind === "dataset") {
      const u = hfByPaper.get(a.paperId) ?? { model: { id: null, url: null, count: 0 }, dataset: { id: null, url: null, count: 0 } };
      const rep = u[a.kind];
      rep.count += 1;
      const href = a.url ?? (a.hfId ? `https://huggingface.co/${a.kind === "dataset" ? "datasets/" : ""}${a.hfId}` : null);
      if (rep.url == null && href) { rep.url = href; rep.id = a.hfId ?? null; }
      hfByPaper.set(a.paperId, u);
    }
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

  // (E-3 §1.10: 구 lane 2패스 추정 — fields/semantic 이웃/개념 다수결 — 은 lane 철거로 제거.
  //  노드 색·상위 그룹은 이제 myArea(primary task 조인)가 든다. 개념·스텁·미매핑은 misc 기본.)

  const tMap = new Map(paperRows.map((p) => [p.id, monthValue(p.publicationDate)] as const));

  // Task 2: 저자 맵 — 논문별 제1저자명(position 0)·총 저자 수. paperAuthorRows는 paperId·position 오름차순.
  const authorsByPaper = new Map<string, { first: string | null; count: number }>();
  for (const pa of paperAuthorRows) {
    let e = authorsByPaper.get(pa.paperId);
    if (!e) { e = { first: null, count: 0 }; authorsByPaper.set(pa.paperId, e); }
    e.count += 1;
    if (pa.position === 0) e.first = pa.name;
  }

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
      // 혜성 점수(07-17i 개정 — CWC 의존 탈피): 1순위 = GitHub 직접 측정(repo_stats.starsPerHour —
      //   이 논문 레포들의 최대, 주간 평균 스타/시간). 부트스트랩·미커버 동안 2순위 CWC trending 폴백
      //   (papers.trendingScore 양수 → 레포 max). 두 값 다 "스타/시간" 단위라 혜성 임계(상위 20%) 호환.
      const ghVelocity = allRepos.reduce<number | null>((m, r) => {
        const v = r.owner && r.name ? ghVelocityByKey.get(`${r.owner}/${r.name}`) : undefined;
        if (v != null) return m == null ? v : Math.max(m, v);
        return m;
      }, null);
      const repoMaxTrending = allRepos.reduce<number | null>((m, r) => {
        if (r.trendingScore != null && r.trendingScore > 0) return m == null ? r.trendingScore : Math.max(m, r.trendingScore);
        return m;
      }, null);
      const cwcTrending = (p.trendingScore != null && p.trendingScore > 0) ? p.trendingScore : repoMaxTrending;
      const trendingScore = ghVelocity ?? cwcTrending;
      const trendingSource: "gh" | "cwc" | null = ghVelocity != null ? "gh" : cwcTrending != null ? "cwc" : null;
      const ma = myAreaByPaper.get(p.id) ?? MISC_AREA;
      return {
        id: p.id,
        kind: "paper" as const,
        title,
        alias: nodeAlias(title),
        myAreaSlug: ma.slug,
        myAreaName: ma.name,
        myAreaHue: ma.hue,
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
        trendingSource,
        isStub: false,
        orgs: extractOrgs(p),
        firstAuthorName: authorsByPaper.get(p.id)?.first ?? null,
        authorCount: authorsByPaper.get(p.id)?.count ?? 0,
        repoKeys: repos
          .filter((r) => r.owner && r.name)
          .map((r) => `${r.owner}/${r.name}`),
        hasOfficialRepo: allRepos.some((r) => r.isOfficial),
        officialRepoStars,
        artifactKinds: [...(artifactKindsByPaper.get(p.id) ?? [])],
        hfModelUrl: hfByPaper.get(p.id)?.model.url ?? null,
        hfModelId: hfByPaper.get(p.id)?.model.id ?? null,
        hfModelCount: hfByPaper.get(p.id)?.model.count ?? 0,
        hfDatasetUrl: hfByPaper.get(p.id)?.dataset.url ?? null,
        hfDatasetId: hfByPaper.get(p.id)?.dataset.id ?? null,
        hfDatasetCount: hfByPaper.get(p.id)?.dataset.count ?? 0,
        highlightCount: highlightCountByPaper.get(p.id) ?? 0,
        methodSlugs: methodSlugsByPaper.get(p.id) ?? [],
        mapStatus: p.mapStatus, // F-1 §6.6 (전량 전달 — 클라가 active만 렌더, shelved는 도크가 소비)
        venueSlug: p.venueId ? venueById.get(p.venueId)?.slug ?? null : null,
        venueShort: p.venueId ? venueById.get(p.venueId)?.shortName ?? null : null,
      };
    }),
    ...promoted.map(([concept, ids]) => ({
      id: `concept:${concept}`,
      kind: "concept" as const,
      title: concept,
      alias: concept,
      // 개념 노드는 misc 기본(§1.10) — 지도는 개념을 버블로 그리며 색 소비 없음.
      myAreaSlug: MISC_AREA.slug,
      myAreaName: MISC_AREA.name,
      myAreaHue: MISC_AREA.hue,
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
      trendingSource: null,
      isStub: false,
      orgs: [],
      firstAuthorName: null, // 개념·스텁은 논문 실물 아님 — 저자 없음
      authorCount: 0,
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      hfModelUrl: null,
      hfModelId: null,
      hfModelCount: 0,
      hfDatasetUrl: null,
      hfDatasetId: null,
      hfDatasetCount: 0,
      highlightCount: 0,
      methodSlugs: [],
      mapStatus: "active" as const, // 개념 노드는 논문이 아니므로 상시 렌더 대상
      venueSlug: null,
      venueShort: null,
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
      myAreaSlug: MISC_AREA.slug,
      myAreaName: MISC_AREA.name,
      myAreaHue: MISC_AREA.hue,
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
      trendingSource: null,
      isStub: true,
      orgs: [],
      firstAuthorName: null, // 개념·스텁은 논문 실물 아님 — 저자 없음
      authorCount: 0,
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      hfModelUrl: null,
      hfModelId: null,
      hfModelCount: 0,
      hfDatasetUrl: null,
      hfDatasetId: null,
      hfDatasetCount: 0,
      highlightCount: 0,
      methodSlugs: [],
      mapStatus: "active" as const, // 스텁은 논문 실물이 아니므로 상시 렌더 대상(윤곽원)
      venueSlug: null,
      venueShort: null,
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
      myAreaSlug: MISC_AREA.slug,
      myAreaName: MISC_AREA.name,
      myAreaHue: MISC_AREA.hue,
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
      trendingSource: null,
      isStub: true,
      orgs: [],
      firstAuthorName: null, // 개념·스텁은 논문 실물 아님 — 저자 없음
      authorCount: 0,
      repoKeys: [],
      hasOfficialRepo: false,
      officialRepoStars: 0,
      artifactKinds: [],
      hfModelUrl: null,
      hfModelId: null,
      hfModelCount: 0,
      hfDatasetUrl: null,
      hfDatasetId: null,
      hfDatasetCount: 0,
      highlightCount: 0,
      methodSlugs: [],
      mapStatus: "active" as const, // 스텁은 논문 실물이 아니므로 상시 렌더 대상(윤곽원)
      venueSlug: null,
      venueShort: null,
    });
    for (const pid of referencingPapers) {
      stubLinks.push({ source: pid, target: stubId, type: "stub", weight: 1, directed: true });
    }
  }

  const linksOut: G2Link[] = [];
  // 07-18 단일 원천화: cites 링크 = 1급 진실 citations 직접(캐시 조인 폐지 — §6.5 ④).
  // 방향은 citations가 본질적으로 방향쌍(인용자 신→피인용 구, build의 시간 게이트가 보장) —
  // 월값 재판정 불요. weight = max(1, grade)로 구 캐시 스케일 유지.
  for (const r of citationRows) {
    linksOut.push({
      source: r.citingId, target: r.citedId, type: "cites",
      weight: Math.max(1, r.grade), directed: true,
      tier: r.tier as "load" | "nominal", grade: r.grade,
    });
  }
  for (const e of edgeRows) {
    // (W1-E22: 구 "citation 잔존 캐시" 방어 가드 제거 — enum에서 citation 자체가 사라짐)
    linksOut.push({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight, directed: false });
  }
  for (const [concept, ids] of promoted) {
    for (const id of ids) {
      linksOut.push({ source: id, target: `concept:${concept}`, type: "concept", weight: 1, directed: false });
    }
  }

  const allNodes = [...nodes, ...stubNodes];
  // F-1 §6.6: pending_entry 제외로 끊긴 간선(양 끝 중 하나가 노드 집합에 없음)을 걸러 낸다 —
  //   BFS·번들·잉크가 유령 없는 id를 참조하지 않게(shelved는 노드 집합에 남아 있어 통과).
  const nodeIds = new Set(allNodes.map((n) => n.id));
  const allLinks = [...linksOut, ...stubLinks].filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target));

  return { nodes: allNodes, links: allLinks };
}
