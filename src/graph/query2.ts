import { sql, eq, asc, inArray } from "drizzle-orm";
import { papers, edges, paperReception, citations, paperTasks, tasks, areas, paperRepos, paperArtifacts, highlights, paperReferences, paperMethods, methods, repoStats, venues, authors, paperAuthors, paperCitationHistory, repoStarHistory, paperInstitutions } from "@/db/schema";
import { citationJumpOf, citationVelocityOf, starVelocityOf, type CitationObservation, type StarObservation } from "./citation-velocity";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";
// 기관 스펙 §15: 노드의 기관은 서재·팔레트·논문 머리와 같은 한 규칙(institutions/display.ts — paper_institutions를 상위로 접은 이름).
//   구 normalizeOrg(부분 문자열 사슬)와 CWC organizations·papers.org 추출 사슬은 지웠다(papers.org는 링크 없는 논문의 폴백으로만 남는다).
import { loadAliasMap, loadInstitutionsById } from "@/institutions/rebuild";
import { orgSearchLine, paperOrgsOf } from "@/institutions/display";
// 앵커 묶음(스펙 §3): 노드의 색·상위 그룹은 앵커 소속이 든다 — loadPaperAnchors를 요청당 1회(A7 저장 없음).
//   잔여(문턱 미달·임베딩 없음)·스텁 = id/slug/name null + RESIDUAL_ANCHOR.hue. 통계 도넛(map-stats)도 같은 로더를 읽는다(G-1).
import { loadPaperAnchors, paperAnchorOf, type AnchorFit } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { yearOf } from "@/lib/year";
import { arxivMonthDate } from "@/ingest/arxiv-date";
// 가스 별의 확인 결과(출처 은하수 v8.8 — 2026-11-19): 출처가 없는 논문의 "누구 차례" 술어 한 벌에서 한 낱말과 재확인 한 마디를 읽는다.
import { venueGasState, venueRecheckNote } from "@/ops/venue-awaiting";
import { isBibliographyOnly, type NoPdfReason } from "@/papers/no-pdf";

// (구 CONCEPT_MIN_PAPERS(개념 승격 하한 3편)는 08-04 제거 — 승격 원천이던 wiki_links가 동결로 0행.)

export type G2Node = {
  id: string; // 논문 uuid 또는 "stub:{arxivId}"
  // (구 "concept" kind는 감사 B4(A13)에서 계약째 삭제 — 08-04 위키 동결 뒤 서버가 낸 적이 없고, 그것을 그리던
  //  graph3-client 개념 버블(convex hull)도 함께 지웠다. 지도 "개념 모드"(methodSlugs 허브 배치)는 2026-11-18에 걷었고, methodSlugs는 검색·?concept= 찾기가 읽는다.)
  kind: "paper" | "stub";
  title: string;
  alias: string;
  // 앵커 소속(앵커 묶음 §3) — 서버가 loadPaperAnchors로 계산해 싣는다. 잔여·스텁 = id/slug/name null + 회색.
  //   집계 키는 anchorId(판정 R17 — 같은 이름의 개념·태스크 앵커가 합쳐지지 않게), 화면 글자는 anchorName.
  anchorId: string | null;    // 1순위 앵커 행 id · 잔여 null(집계는 RESIDUAL_ANCHOR.key로 읽는다)
  anchorSlug: string | null;  // 1순위 앵커 엔티티 slug(개념·태스크) · 잔여 null
  anchorName: string | null;  // 1순위 앵커 이름(섹터 라벨·검색) · 잔여 null(화면은 RESIDUAL_ANCHOR.name)
  anchorHue: string;          // hueForPosition(position) · 잔여 RESIDUAL_ANCHOR.hue — 전 모드 노드 채움색
  anchorSims: number[];       // 앵커 전체에 대한 centered cosine(anchors.position 순 — R2) · 앵커 0·임베딩 없음 = []
  // 앵커 맞춤(별 카드 한 줄 — 지도 보기 구조 2026-11-18 §4.3): 두 앵커 사이(1·2순위 차 < AMBIGUOUS_MARGIN) · 잔여의 가장 가까운 앵커.
  //   로더(anchors/load.ts fitOf)가 앵커 인덱스(R24)로 정한다 — 클라가 anchorSims로 다시 짜지 않는다. 스텁·벡터 없음 = null.
  anchorFit: AnchorFit | null;
  t: number | null; // 연+월 연속 스케일 x값. 무날짜는 null(자유 배치)
  isMilestone: boolean;
  degree: number;
  reception: number;
  // 접기 전 기관 이름 한 줄("Google DeepMind, Stanford University" — display.ts orgSearchLine). 표시가 아니라 검색 재료다:
  //   지도 검색(matchNodes)이 orgs(접은 이름)와 함께 읽어 하위 조직 이름으로도 찾는다. 없으면 null.
  org: string | null;
  createdAtMs: number; // 신생 글로우(lastVisit 대비) 판정용
  citationCount: number | null; // §2.1 실제 인용수(S2). null=미수확. nodeRadiusByCitations 소비.
  influentialCitationCount: number | null; // §2.1 영향력 인용수(S2). null=미수확. 발광 스케일 소비.
  // E-2 §1.9 확장 필드 ──────────────────────────────────────────────────────
  primaryTaskSlug: string | null;   // CWC primary task slug
  areaName: string | null;          // CWC area 이름 (섹터 배치)
  // 혜성 2묶음(10-23 — 속도 기준 둘, 구 trendingScore·출처 칸은 은퇴): 단위는 둘 다 "주당".
  citationVelocity: number | null;  // 인용 속도(주당) — paper_citation_history 실측만(두 점·6일 이상·최근 28일 창, citation-velocity.ts) · 별 혜성 판정
  // 창(28일) 안에 보정 점프가 있었나(혜성 기준, 지도 UX 스펙 §11) — 속도와 같은 이력·같은 창(citation-velocity citationJumpOf):
  //   이웃한 두 관측 사이에 앞 값 + 50을 넘게 뛰었다(NeRF 0 → 928). true면 혜성이 아니다. 스텁·이력 없음 = false. 고르기는 src/graph/comet-rise.ts.
  citationJump: boolean;
  starVelocity: number | null;      // 공식 레포 스타 속도(주당) — repo_star_history 실측만(같은 규칙, 사라진 레포 제외) · 위성 꼬리 판정
  isStub: boolean;                  // 스텁(미보유) 노드 여부
  orgs: string[];                   // 이 논문의 기관 — 한 줄 표시 이름(상위로 접고 중복 제거 · display.ts, 기관 스펙 §15). 카드 메타 = orgs[0]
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
  methodSlugs: string[];            // 이 논문의 개념(메서드) slug 목록 — 지도 검색(matchNodes)·개념 찾기(?concept=)가 읽는다(옛 개념 탭 허브 배치는 2026-11-18에 걷었다)
  // F-1 §6.6 지도 멤버십: 'active'(지도 실물)·'shelved'(렌더 제외 — 좌하단 도크 대기)·'pending_entry'(미입장·미렌더).
  //   graph3-client가 active만 레이아웃·렌더. 스텁 노드는 논문이 아니므로 'active'.
  mapStatus: "active" | "shelved" | "pending_entry";
  // §9 venue 렌즈(07-18): 정본 슬러그·약칭 — ?venue= 스포트라이트·표시용. null=미게재/비논문.
  venueSlug: string | null;
  venueShort: string | null;
  // 출처 은하수 빛줄기(지도 UX §13 · 2026-11-18): 학회·저널에 실린 해(papers.venue_year — 학회 목록 채널 등이 확정한 것만, 모르면 null)와
  //   arXiv에 처음 올라온 달(arXiv id 연월 → t와 같은 눈금, 구형 id·없음 = null). 학회 해가 arXiv 해보다 늦으면 가스에서 제 물줄기로 오르는 빛줄기를 그린다.
  venueYear: number | null;
  arxivT: number | null;
  // 가스 별(출처 없음 — venue_id null인 논문)의 확인 결과(출처 은하수 v8.8 · 2026-11-19): state = none 찾아봤지만 출처 없음 · unsure 출처 못 정함 ·
  //   unchecked 아직 찾아보지 않음(venue-awaiting venueGasState) · checkedAt = 그 확인의 날(ISO — 없으면 null) · note = 다음 재확인 날짜 또는 재확인을
  //   멈춘 까닭(venueRecheckNote — 인박스 선택 카드와 같은 한 마디). 출처가 있는 논문·스텁 = null. 범례·가스 카드의 나눔과 별 카드 한 줄의 재료.
  venueGas: { state: "none" | "unsure" | "unchecked"; checkedAt: string | null; note: string | null } | null;
  // 서지만 있는 논문(2026-11-25 — 공개 PDF를 얻지 못해 본문이 없다, src/papers/no-pdf.ts isBibliographyOnly 한 술어)이면 그 까닭 · 아니면 null(스텁도 null).
  //   지도가 속이 빈 옅은 별로 그리고(star-render bodiless) 별 카드가 까닭 한 마디와 `PDF 올리기 →`를 단다.
  noPdf: NoPdfReason | null;
};
// cites: source=인용자(신)→피인용(구) — citations 방향쌍 고유·항상 directed(07-18 단일 원천화,
// 동월 쌍은 build 시간 게이트가 원천 배제)(구 concept 링크 타입은 감사 B4에서 삭제 — kind 주석 참조)
// / semantic: 무방향(edges 잔여 1종 — "wiki"는 08-04 enum에서 제거)
// stub: 코퍼스 밖 스텁으로의 간선 (E-2 §1.9)
export type G2Link = {
  source: string;
  target: string;
  type: "cites" | "semantic" | "stub";
  weight: number;
  directed: boolean;
  tier?: "load" | "nominal"; // cites 전용 (§3.3 — 상시 잉크 필터의 술어)
  grade?: number;            // 하중 신호 수 1~3 (§3.3 — 3등급 잉크)
};
/** cohort(별빛 띠 §10): 해마다 동년 중앙값 — 서재가 인용한 그해 논문들의 인용 수 중앙값(cohortMedians). */
export type Graph2 = {
  nodes: G2Node[]; links: G2Link[]; cohort?: Record<number, number>;
  /** 앵커 목록(position 순 = 색 순서) — 논문이 0편인 앵커까지. 하늘의 앵커 순서(src/graph/anchor-order.ts)의 재료이자 칩·범례의 이름표. */
  anchors?: { id: string; name: string; hue: string }[];
};

export const monthValue = (pub: string | null): number | null => {
  const year = yearOf(pub);
  if (pub == null || year == null) return null;
  const month = /^\d{4}-(\d{2})/.test(pub) ? parseInt(pub.slice(5, 7), 10) : 6; // 연도만 있으면 연중
  return year + (month - 0.5) / 12;
};

/** now = 가스 별의 재확인 한 마디(venueRecheckNote — 다음 재확인 날짜·멈춘 까닭)의 기준 시각. */
export async function loadGraph2(db: Db, now: Date = new Date()): Promise<Graph2> {
  const [
    paperRows,
    edgeRows,
    receptionRows,
    citationRows,
    paperTaskRows,
    taskRows,
    areaRows,
    repoRows,
    artifactRows,
    highlightRows,
    referenceRows,
    methodRows,
    repoStatRows,
    venueRows,
    paperAuthorRows,
    citationHistoryRows,
    starHistoryRows,
    institutionLinkRows,
  ] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        fields: papers.fields,
        publicationDate: papers.publicationDate,
        isMilestone: papers.isMilestone,
        org: papers.org, // 기관 링크가 없는 논문의 폴백 재료(display.ts) — 노드에 그대로 싣지 않는다
        createdAt: papers.createdAt,
        citationCount: papers.citationCount,
        influentialCitationCount: papers.influentialCitationCount,
        arxivId: papers.arxivId,
        s2Id: papers.s2Id,
        cwcSuccessors: papers.cwcSuccessors,
        cwcPredecessors: papers.cwcPredecessors,
        mapStatus: papers.mapStatus,
        venueId: papers.venueId,
        venueYear: papers.venueYear,
        venueCheckedAt: papers.venueCheckedAt,
        venueCheck: papers.venueCheck,
        pdfPath: papers.pdfPath,
        noPdfReason: papers.noPdfReason,
      })
      // F-1 §6.6: query2는 전량 전달(mapStatus 실어서) — 도크(shelved 목록)·통계 대비. 렌더·히트·레이아웃
      //   필터(active만)는 graph3-client 몫. pending_entry는 클라 렌더 필터에서 자연 제외(active 아님).
      .from(papers),
    db.select().from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
    db.select().from(citations).where(inArray(citations.status, CONFIRMED_CITATION_STATUSES)),
    db.select().from(paperTasks),
    db.select().from(tasks),
    db.select().from(areas),
    db.select({
      paperId: paperRepos.paperId,
      owner: paperRepos.owner,
      name: paperRepos.name,
      stars: paperRepos.stars,
      isOfficial: paperRepos.isOfficial,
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
      citedCitationCount: paperReferences.citedCitationCount,
    }).from(paperReferences),
    db.select({
      paperId: paperMethods.paperId,
      slug: methods.slug,
    }).from(paperMethods).innerJoin(methods, eq(paperMethods.methodId, methods.id)),
    // 사라진 레포(gone_at) — 위성 꼬리 스타 속도에서 뺀다(스타/시간 폴백은 쓰지 않는다 — 실측 이력만).
    db.select({ repoKey: repoStats.repoKey, goneAt: repoStats.goneAt }).from(repoStats),
    // §9 venue 렌즈(07-18): 정본 약칭·슬러그 — 노드에 실어 ?venue= 스포트라이트가 소비.
    db.select({ id: venues.id, slug: venues.slug, shortName: venues.shortName }).from(venues),
    // Task 2: 저자 조인 — 논문별 제1저자명(position 0)·총 저자 수. 카드 메타 줄 원천.
    db
      .select({ paperId: paperAuthors.paperId, name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
      .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position)),
    // 혜성 2묶음: 속도 재료 두 이력(관측 점 — 속도는 저장하지 않고 여기서 계산).
    db.select({ paperId: paperCitationHistory.paperId, observedAt: paperCitationHistory.observedAt, citationCount: paperCitationHistory.citationCount })
      .from(paperCitationHistory),
    db.select({ repoKey: repoStarHistory.repoKey, observedAt: repoStarHistory.observedAt, stars: repoStarHistory.stars })
      .from(repoStarHistory),
    // 기관 링크(기관 스펙 §15 — 재구축 파생, 첫 쪽 소속이 원천) — 노드 orgs·org의 재료(display.ts).
    db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
      .from(paperInstitutions),
  ]);
  // 기관 이름(기관 스펙 §15) — 서재·팔레트·논문 머리와 같은 한 규칙(display.ts): 링크를 상위(모기업) 이름으로 접어 orgs,
  //   접기 전 이름은 검색용 org 한 줄. 링크가 없는 논문만 papers.org를 같은 접기로(원장에 없으면 원문 trim).
  const institutionsById = await loadInstitutionsById(db);
  const aliasMap = await loadAliasMap(db, institutionsById);
  const orgsByPaper = paperOrgsOf(paperRows, institutionLinkRows, { insts: institutionsById, aliasMap });
  const anchorView = await loadPaperAnchors(db); // 앵커 소속 — 요청당 1회(Global Constraints — 파생 사본 금지)
  // 속도 재료(혜성 2묶음): 논문별 인용 관측 · 레포별 스타 관측(실측만 — citation-velocity.ts). 사라진 레포(gone_at)는 속도 계산에서 뺀다
  //   (지난 속도가 남으면 지도가 아직 크는 레포로 읽는다 — github.ts가 starsPerHour를 비우는 것과 같은 이유).
  const citationObsByPaper = new Map<string, CitationObservation[]>();
  for (const r of citationHistoryRows) {
    const arr = citationObsByPaper.get(r.paperId) ?? [];
    arr.push({ observedAt: r.observedAt, citationCount: r.citationCount });
    citationObsByPaper.set(r.paperId, arr);
  }
  const starObsByKey = new Map<string, StarObservation[]>();
  for (const r of starHistoryRows) {
    const arr = starObsByKey.get(r.repoKey) ?? [];
    arr.push({ observedAt: r.observedAt, stars: r.stars });
    starObsByKey.set(r.repoKey, arr);
  }
  const goneKeys = new Set(repoStatRows.filter((r) => r.goneAt != null).map((r) => r.repoKey));
  const starVelocityOfKey = (key: string): number | null =>
    goneKeys.has(key) ? null : starVelocityOf(starObsByKey.get(key) ?? []);
  const venueById = new Map(venueRows.map((v) => [v.id, v] as const));

  // (구 tierMap은 07-18 단일 원천화로 폐지 — cites 링크가 citationRows에서 직접 생성돼 조인 불요.)

  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  // degree = 인용(citations 직접 — 07-18 단일 원천화 후속: edges에서 citation이 빠져 라벨
  // "연결 N"·반지름 폴백이 축소되던 리뷰 발견) + semantic(08-04 위키 동결 정리 후 edges 잔여 1종).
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

  // primaryTask 슬러그·CWC area맵(참조용).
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
  const reposByPaper = new Map<string, { owner: string | null; name: string | null; stars: number; isOfficial: boolean }[]>();
  for (const r of repoRows) {
    const arr = reposByPaper.get(r.paperId) ?? [];
    arr.push({ owner: r.owner, name: r.name, stars: r.stars ?? 0, isOfficial: r.isOfficial });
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

  // (구 개념 승격(wiki_pages paper 페이지 → wiki_links 대상 slug를 3편 이상이 공유하면 concept 노드로
  //  승격 + uses-concept 링크)은 08-04 제거 — 2026-07-13 위키 동결로 두 테이블이 0행이라 실측
  //  /api/graph에서 개념 노드·링크가 이미 0개였다. G2Node.kind·G2Link.type의 "concept"도 감사 B4(A13)에서
  //  계약째 지웠다. 회귀 방어는 tests/graph/wiki-freeze.test.ts.)

  // (E-3 §1.10: 구 lane 2패스 추정 — fields/semantic 이웃/개념 다수결 — 은 lane 철거로 제거.
  //  노드 색·상위 그룹은 앵커 소속(loadPaperAnchors)이 든다. 스텁·잔여는 회색.)

  const tMap = new Map(paperRows.map((p) => [p.id, monthValue(p.publicationDate)] as const));

  // Task 2: 저자 맵 — 논문별 제1저자명(position 0)·총 저자 수. paperAuthorRows는 paperId·position 오름차순.
  const authorsByPaper = new Map<string, { first: string | null; count: number }>();
  for (const pa of paperAuthorRows) {
    let e = authorsByPaper.get(pa.paperId);
    if (!e) { e = { first: null, count: 0 }; authorsByPaper.set(pa.paperId, e); }
    e.count += 1;
    if (pa.position === 0) e.first = pa.name;
  }

  // (구 orgs 폴백 체인 — CWC papers.organizations → papers.org — 은 기관 스펙 §15에서 지웠다. 11-15 실DB 177편이 CWC 기관을 보여
  //  논문 페이지·서재와 다른 기관이 지도에 떴다. 이제 위 orgsByPaper 한 벌.)

  const nodes: G2Node[] = [
    ...paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      const allRepos = (reposByPaper.get(p.id) ?? []).sort((a, b) => b.stars - a.stars);
      const repos = allRepos.slice(0, 3);
      // 대표 공식 레포 스타 수(위성 반경): 공식 레포 중 최대 스타. 공식 없으면 0.
      // hasOfficialRepo·officialRepoStars 둘 다 allRepos 기준 — 상위 3 자르기 전 전체에서 판정(리뷰 M-1 통일).
      const officialRepoStars = allRepos.filter((r) => r.isOfficial).reduce((m, r) => Math.max(m, r.stars), 0);
      // 속도 둘(혜성 2묶음 — 구 혜성 점수(gh 스타/시간 → CWC trending 폴백)는 은퇴, CWC trending은 지도에서 더 읽지 않는다):
      //   인용 속도 = 이 논문의 인용 관측(실측만 — 두 점·6일·최근 4주 창, 이력이 없으면 null) → 별 혜성.
      //   스타 속도 = 공식 레포들의 스타 속도 최대(같은 규칙 · 위성 꼬리는 공식 레포 위성에 붙는다) → 위성 꼬리.
      const citationVelocity = citationVelocityOf(citationObsByPaper.get(p.id) ?? []);
      const citationJump = citationJumpOf(citationObsByPaper.get(p.id) ?? []); // 혜성 기준(§11) — 같은 이력·같은 창
      const starVelocity = allRepos.reduce<number | null>((m, r) => {
        if (!r.isOfficial || !r.owner || !r.name) return m;
        const v = starVelocityOfKey(`${r.owner}/${r.name}`);
        return v == null ? m : m == null ? v : Math.max(m, v);
      }, null);
      const an = paperAnchorOf(anchorView, p.id);
      return {
        id: p.id,
        kind: "paper" as const,
        title,
        alias: nodeAlias(title),
        anchorId: an.anchorId,
        anchorSlug: an.slug,
        anchorName: an.name,
        anchorHue: an.hue,
        anchorSims: an.sims,
        anchorFit: an.fit,
        t: tMap.get(p.id) ?? null,
        isMilestone: p.isMilestone,
        degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0,
        org: orgSearchLine(orgsByPaper.get(p.id)),
        createdAtMs: p.createdAt.getTime(),
        citationCount: p.citationCount ?? null,
        influentialCitationCount: p.influentialCitationCount ?? null,
        // E-2 확장 필드
        primaryTaskSlug: primaryTaskSlugByPaper.get(p.id) ?? null,
        areaName: primaryAreaNameByPaper.get(p.id) ?? null,
        citationVelocity,
        citationJump,
        starVelocity,
        isStub: false,
        orgs: orgsByPaper.get(p.id)?.names ?? [],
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
        venueYear: p.venueId ? p.venueYear ?? null : null,
        arxivT: monthValue(arxivMonthDate(p.arxivId)),
        venueGas: p.venueId ? null : {
          state: venueGasState(p),
          checkedAt: p.venueCheckedAt ? p.venueCheckedAt.toISOString() : null,
          note: venueRecheckNote({ ...p, venue: null, venueVerifyAttempts: 0 }, now),
        },
        noPdf: isBibliographyOnly(p) ? p.noPdfReason : null,
      };
    }),
    // (구 개념 노드 주입은 08-04 제거 — 위 승격 집계와 함께 소멸. kind "concept"도 B4에서 계약째 삭제.)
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
      anchorId: null,
      anchorSlug: null,
      anchorName: null,
      anchorHue: RESIDUAL_ANCHOR.hue,
      anchorSims: [],
      anchorFit: null,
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
      citationVelocity: null,
      citationJump: false,
      starVelocity: null,
      isStub: true,
      orgs: [],
      firstAuthorName: null, // 스텁은 논문 실물 아님 — 저자 없음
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
      venueYear: null,
      arxivT: null,
      venueGas: null,
      noPdf: null,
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
      anchorId: null,
      anchorSlug: null,
      anchorName: null,
      anchorHue: RESIDUAL_ANCHOR.hue,
      anchorSims: [],
      anchorFit: null,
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
      citationVelocity: null,
      citationJump: false,
      starVelocity: null,
      isStub: true,
      orgs: [],
      firstAuthorName: null, // 스텁은 논문 실물 아님 — 저자 없음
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
      venueYear: null,
      arxivT: null,
      venueGas: null,
      noPdf: null,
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
  // (구 uses-concept 링크 주입은 08-04 제거 — 개념 승격 집계와 함께 소멸.)

  const allNodes = [...nodes, ...stubNodes];
  // F-1 §6.6: pending_entry 제외로 끊긴 간선(양 끝 중 하나가 노드 집합에 없음)을 걸러 낸다 —
  //   BFS·번들·잉크가 유령 없는 id를 참조하지 않게(shelved는 노드 집합에 남아 있어 통과).
  const nodeIds = new Set(allNodes.map((n) => n.id));
  const allLinks = [...linksOut, ...stubLinks].filter((l) => nodeIds.has(l.source) && nodeIds.has(l.target));

  return {
    nodes: allNodes, links: allLinks, cohort: cohortMedians(referenceRows),
    anchors: anchorView.anchors.map((a) => ({ id: a.id, name: a.name, hue: a.hue })),
  };
}

/** 동년 중앙값(별빛 띠 §10) — 해마다 이 서재가 인용한 논문들(cited_s2_id로 한 번씩, 행마다 다르면 가장 큰 수)의 인용 수 중앙값.
 *  서재 논문만으로 재면 해마다 편수가 적고 고전이 끌어올려 흔들린다(11-14: 2015년 3편 중앙 49,680 · 2020년 17편 1,289 대
 *  참고문헌 377편 321 · 741편 168) — 서재가 인용한 논문 전체를 그해의 모집단으로 쓴다. */
export function cohortMedians(rows: readonly { citedS2Id: string | null; citedYear: number | null; citedCitationCount: number | null }[]): Record<number, number> {
  const best = new Map<string, { y: number; c: number }>();
  for (const r of rows) {
    if (!r.citedS2Id || r.citedYear == null || r.citedCitationCount == null) continue;
    const cur = best.get(r.citedS2Id);
    if (!cur || r.citedCitationCount > cur.c) best.set(r.citedS2Id, { y: r.citedYear, c: r.citedCitationCount });
  }
  const byYear = new Map<number, number[]>();
  for (const { y, c } of best.values()) { const a = byYear.get(y) ?? []; a.push(c); byYear.set(y, a); }
  const out: Record<number, number> = {};
  for (const [y, cs] of byYear) {
    cs.sort((a, b) => a - b);
    const m = cs.length / 2;
    out[y] = cs.length % 2 ? cs[Math.floor(m)] : (cs[m - 1] + cs[m]) / 2;
  }
  return out;
}
