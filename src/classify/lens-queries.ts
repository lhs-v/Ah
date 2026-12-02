/**
 * E-3 §4 — 렌즈 쿼리(분야·개념). 서버 컴포넌트가 소비.
 *
 * 분야 렌즈(/tasks):
 *   - taskTree: 앵커(position順) 절 → 그 앵커 소속 논문의 태스크(내 논문 1편+만) · 편수 · 대표작 · 잔여 절 꼬리.
 *   - taskDetail: 태스크 메타 · 내 논문 목록 · 대표 자원 · 수집 후보.
 * 개념 렌즈(/concepts): Task 9에서 추가(conceptList·conceptDetail) · 목록 화면은 conceptListByAnchor(앵커 절 + 행 — conceptList는 ⌘K 팔레트가 쓴다).
 *
 * 정렬은 전부 결정론(nulls 명시). 색은 앵커 position 팔레트(src/anchors/palette.ts) — 새 색 발명 금지.
 */

import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { aliasesAwaitingUser } from "@/verify/institution/select";
import {
  papers,
  paperTasks,
  tasks,
  paperRepos,
  paperArtifacts,
  paperReferences,
  methods,
  paperMethods,
  benchmarks,
  paperBenchmarks,
  authors,
  paperAuthors,
  authorIdentityRevisions,
  entityRevisions,
  jobRuns,
  institutions,
  institutionAliases,
  institutionAliasRevisions,
  paperInstitutions,
  AUTHOR_ENTITY_MIN_PAPERS,
  INSTITUTION_VERIFY_MAX_ATTEMPTS,
  type AuthorLink,
  type AuthorProfileSnapshot,
  type AuthorPaperSnap,
  type InstitutionLink,
  type InstitutionProfileSnapshot,
  type AnchorRow,
} from "@/db/schema";
import type { Db } from "@/db/client";
import {
  descriptionFromSections, loadEntitySections, type EntitySectionEntry, type ResolvedDescription,
} from "@/classify/entity-description";
import { computeOverlap } from "@/verify/author/local-evidence";
import { aliasKey, loadAliasMap, loadInstitutionsById, type InstitutionPreload, type InstitutionRow } from "@/institutions/rebuild";
import { flowsOf, institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { familyPaperSets, institutionFamily, libraryMembersOf } from "@/institutions/family";
import { VIA_RANK } from "@/institutions/display";
import { aliasOccurrences, isUnused } from "@/institutions/occurrences";
import { institutionTrajectory } from "@/institutions/trajectory";
import { foldsInto, foldsIntoAny, institutionAuthorCounts, institutionAuthorTotals } from "@/institutions/author-counts";
import { loadPaperAnchors, paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { anchorDistFields, type AnchorDistFields } from "@/anchors/distribution";
import { listAnchors } from "@/anchors/store";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { GENERIC_SHARE } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { yearOf, yearStr } from "@/lib/year";
import { loadAuthorVariants, type AuthorVariant } from "@/authors/aliases";

// ── taskTree ─────────────────────────────────────────────────────────────

export type TaskTreeItem = {
  taskId: string;
  slug: string;
  name: string;
  count: number; // 내 논문 편수(distinct)
  topTitle: string | null; // 대표작(피인용 최대 1편 제목)
  lastYear: number | null; // 이 절 안 그 태스크 논문의 최근 연도(/tasks ?sort=recent) — 연도 없는 논문은 건너뛴다
};

export type TaskTreeArea = {
  key: string;             // anchorId | RESIDUAL_ANCHOR.key — /tasks?anchor= 필터 값·React key(R17: slug가 아니다)
  anchorId: string | null; // null = 잔여 절(어느 앵커에도 문턱 미달·벡터 없음 — A3: 군집·이름 없음, 라벨만 RESIDUAL_ANCHOR)
  name: string;
  hue: string;
  count: number; // 이 절 소속 내 논문 편수(distinct — 한 논문이 태스크 둘에 걸려도 1)
  tasks: TaskTreeItem[];
};

/**
 * 앵커(position順) 절 → 그 앵커 소속 **논문**의 태스크. 소속은 논문 단위라 한 태스크가 두 절에 나란히 설 수 있다(교차, A2).
 * - 절은 소속 논문이 있는 것만(빈 앵커 생략) · 잔여 절은 꼬리.
 * - 태스크는 편수 내림 → 이름 오름(결정론) · 대표작 = 그 절 안 그 태스크 논문 중 citationCount 최대(동률 제목 오름).
 * view: 로더를 이미 부른 호출자가 넘긴다(요청당 1회).
 */
export async function taskTree(db: Db, view?: AnchorsView): Promise<TaskTreeArea[]> {
  // 1) 내 논문이 걸린 (taskId, paperId, citationCount, title) 전량 — primary 무관(태스크 소속 = paperTasks).
  const rows = await db
    .select({
      taskId: paperTasks.taskId,
      slug: tasks.slug,
      name: tasks.name,
      paperId: papers.id,
      citationCount: papers.citationCount,
      title: papers.title,
      publicationDate: papers.publicationDate,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .innerJoin(papers, eq(papers.id, paperTasks.paperId));

  // 2) 논문 → 앵커(로더 1회). 절 순서 = view.anchors 순서(position asc), 잔여는 그 뒤.
  const v = view ?? (await loadPaperAnchors(db));
  const statById = new Map(v.anchors.map((a, i) => [a.id, { a, order: i }] as const));

  // 3) 절 × 태스크 집계
  type Agg = { taskId: string; slug: string; name: string; papers: Set<string>; top: { cc: number; title: string | null } | null; lastYear: number | null };
  type Sec = { key: string; anchorId: string | null; name: string; hue: string; order: number; papers: Set<string>; tasks: Map<string, Agg> };
  const secs = new Map<string, Sec>();
  for (const r of rows) {
    const hit = statById.get(paperAnchorOf(v, r.paperId).anchorId ?? "");
    const key = hit ? hit.a.id : RESIDUAL_ANCHOR.key;
    let s = secs.get(key);
    if (!s) {
      s = hit
        ? { key, anchorId: hit.a.id, name: hit.a.name, hue: hit.a.hue, order: hit.order, papers: new Set(), tasks: new Map() }
        : { key, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, order: v.anchors.length, papers: new Set(), tasks: new Map() };
      secs.set(key, s);
    }
    s.papers.add(r.paperId);
    let a = s.tasks.get(r.taskId);
    if (!a) {
      a = { taskId: r.taskId, slug: r.slug, name: r.name, papers: new Set(), top: null, lastYear: null };
      s.tasks.set(r.taskId, a);
    }
    a.papers.add(r.paperId);
    const y = yearOf(r.publicationDate);
    if (y != null && (a.lastYear == null || y > a.lastYear)) a.lastYear = y;
    const cc = r.citationCount ?? -1;
    // 대표작 = 피인용 최대(동률은 제목 오름 — 결정론)
    if (a.top == null || cc > a.top.cc || (cc === a.top.cc && (r.title ?? "") < (a.top.title ?? ""))) {
      a.top = { cc, title: r.title };
    }
  }

  // 4) 정렬: 절은 앵커 순서(잔여 꼬리), 태스크는 편수 내림 → 이름 오름
  return [...secs.values()]
    .sort((x, y) => x.order - y.order)
    .map((s) => ({
      key: s.key,
      anchorId: s.anchorId,
      name: s.name,
      hue: s.hue,
      count: s.papers.size,
      tasks: [...s.tasks.values()]
        .map((a) => ({ taskId: a.taskId, slug: a.slug, name: a.name, count: a.papers.size, topTitle: a.top?.title ?? null, lastYear: a.lastYear }))
        .sort((x, y) => y.count - x.count || cmpStr(x.name, y.name)),
    }));
}

// ── taskDetail ───────────────────────────────────────────────────────────

export type TaskPaperRow = {
  id: string;
  title: string | null;
  year: string | null;
  citationCount: number | null;
};

export type TaskResourceRepo = { url: string; owner: string | null; name: string | null; stars: number | null };

export type TaskCollectCandidate = {
  citedS2Id: string | null;
  citedArxivId: string | null;
  citedTitle: string | null;
  citedYear: number | null;
  citedOpenAccessPdfUrl: string | null;
  citers: number; // 이 태스크 논문 중 몇 편이 공통 인용하는지
};

export type TaskDetail = {
  taskId: string;
  slug: string;
  name: string;
  // 설명 두 층의 결과(우리 층 우선·CWC 폴백) + 출처. 소비처는 저장소를 직접 읽지 않는다.
  description: ResolvedDescription;
  // 이 태스크가 **앵커 자신**이면 그 앵커(색점·/tasks?area= 필터 키) — 아니면 null. 소속은 논문 단위라 태스크엔 대표 앵커가 없다.
  // sectionCount = /tasks 트리에서 그 앵커 절의 편수(taskTree와 같은 셈 — 소속 논문 중 태스크 링크가 있는 것). 0이면 트리에
  // 그 절이 없으므로 페이지는 "앵커 절 →" 링크를 걸지 않는다(빈 필터 화면으로 보내지 않게).
  area: { anchorId: string; name: string; hue: string; sectionCount: number } | null;
  papers: TaskPaperRow[];
  topRepo: TaskResourceRepo | null; // 대표 저장소(내 논문들의 공식 저장소 최고 스타 1)
  artifactCount: number; // 내 논문들의 아티팩트 수 합
  candidates: TaskCollectCandidate[]; // 수집 후보(코퍼스 밖 공통 인용 상위 3)
};

/**
 * 태스크 상세: 메타·내 논문 목록(연도 내림·피인용 보조)·대표 자원·수집 후보.
 * slug 미존재 시 null(page가 notFound 처리).
 * anchorRows(선택): 호출자가 이미 읽은 listAnchors 행 — 상세 페이지는 앵커 토글에도 같은 행을 쓰므로 한 번만 읽어
 * 넘긴다(한 요청에 두 번 읽지 않게 — 절 편수의 로더에도 같은 행을 넘긴다). 없으면 여기서 읽는다.
 */
export async function taskDetail(db: Db, slug: string, anchorRows?: readonly AnchorRow[]): Promise<TaskDetail | null> {
  const [task] = await db.select().from(tasks).where(eq(tasks.slug, slug));
  if (!task) return null;

  // 이 태스크가 앵커 자신인가(listAnchors ≤6행). 색 = hueForPosition(position)(AnchorStat.hue와 같은 규칙).
  const rows = anchorRows ?? await listAnchors(db);
  const anchorRow = rows.find((a) => a.kind === "task" && a.entityId === task.id);
  let area: TaskDetail["area"] = null;
  if (anchorRow) {
    // 절 편수는 소속 계산이 필요하다 — 로더는 이 태스크가 앵커일 때만(≤6 태스크) 부른다. 셈은 taskTree와 같다:
    // 태스크 링크가 있는 논문 중 1순위 앵커가 이것인 논문(distinct).
    const view = await loadPaperAnchors(db, rows);
    const linked = await db.selectDistinct({ paperId: paperTasks.paperId }).from(paperTasks);
    const sectionCount = linked.filter((r) => paperAnchorOf(view, r.paperId).anchorId === anchorRow.id).length;
    area = { anchorId: anchorRow.id, name: task.name, hue: hueForPosition(anchorRow.position), sectionCount };
  }

  // 내 논문 목록(연도 내림 nulls last → 피인용 내림 nulls last → 제목 오름)
  const paperRows = await db
    .select({
      id: papers.id,
      title: papers.title,
      publicationDate: papers.publicationDate,
      citationCount: papers.citationCount,
    })
    .from(paperTasks)
    .innerJoin(papers, eq(papers.id, paperTasks.paperId))
    .where(eq(paperTasks.taskId, task.id))
    .orderBy(
      sql`${papers.publicationDate} DESC NULLS LAST`,
      sql`${papers.citationCount} DESC NULLS LAST`,
      asc(papers.title),
    );
  const myPapers: TaskPaperRow[] = paperRows.map((p) => ({
    id: p.id,
    title: p.title,
    year: yearStr(p.publicationDate),
    citationCount: p.citationCount,
  }));
  const paperIds = myPapers.map((p) => p.id);

  // 대표 자원: 이 논문들의 공식 저장소 중 최고 스타 1편.
  let topRepo: TaskResourceRepo | null = null;
  let artifactCount = 0;
  if (paperIds.length > 0) {
    const repoRows = await db
      .select({ url: paperRepos.url, owner: paperRepos.owner, name: paperRepos.name, stars: paperRepos.stars })
      .from(paperRepos)
      .where(and(inArray(paperRepos.paperId, paperIds), eq(paperRepos.isOfficial, true)))
      .orderBy(sql`${paperRepos.stars} DESC NULLS LAST`)
      .limit(1);
    topRepo = repoRows[0] ?? null;

    const artCountRows = await db
      .select({ n: sql<number>`count(*)` })
      .from(paperArtifacts)
      .where(inArray(paperArtifacts.paperId, paperIds));
    artifactCount = Number(artCountRows[0]?.n ?? 0);
  }

  // 수집 후보: 이 태스크 논문들이 공통 인용하는 코퍼스 밖 참고문헌 상위 3(gaps 축소판).
  const candidates = await taskCollectCandidates(db, paperIds, 3);

  // 우리 층은 컬럼이 아니라 절 저장소에서 온다. 어느 절인지는 descriptionFromSections만 안다.
  // 상세는 엔티티 하나라 조회도 한 번 — 로더가 배열을 받는 건 목록 소비처가 N+1이 되지 않게 하기 위함이다.
  const sections = await loadEntitySections(db, "task", [task.id]);

  return {
    taskId: task.id,
    slug: task.slug,
    name: task.name,
    description: descriptionFromSections(task, sections.get(task.id)),
    area,
    papers: myPapers,
    topRepo,
    artifactCount,
    candidates,
  };
}

/**
 * gaps 로직의 태스크-국소 축소판: 주어진 논문 집합의 참고문헌 중 코퍼스 밖만 골라
 * cited 키(s2Id 우선, 없으면 arxivId)로 집계 → citers 내림 → 인용수 내림 → limit.
 */
async function taskCollectCandidates(db: Db, paperIds: string[], limit: number): Promise<TaskCollectCandidate[]> {
  if (paperIds.length === 0) return [];

  // 코퍼스 보유 식별자(제외용)
  const corpus = await db.select({ s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
  const corpusS2 = new Set(corpus.map((p) => p.s2Id).filter((x): x is string => x != null));
  const corpusArxiv = new Set(corpus.map((p) => p.arxivId).filter((x): x is string => x != null));

  const refs = await db
    .select({
      paperId: paperReferences.paperId,
      citedS2Id: paperReferences.citedS2Id,
      citedArxivId: paperReferences.citedArxivId,
      citedTitle: paperReferences.citedTitle,
      citedYear: paperReferences.citedYear,
      citedCitationCount: paperReferences.citedCitationCount,
      citedOpenAccessPdfUrl: paperReferences.citedOpenAccessPdfUrl,
    })
    .from(paperReferences)
    .where(inArray(paperReferences.paperId, paperIds));

  const grouped = new Map<
    string,
    {
      citedS2Id: string | null;
      citedArxivId: string | null;
      citedTitle: string | null;
      citedYear: number | null;
      citedCitationCount: number | null;
      citedOpenAccessPdfUrl: string | null;
      pids: Set<string>;
    }
  >();
  for (const r of refs) {
    const s2InCorpus = r.citedS2Id != null && corpusS2.has(r.citedS2Id);
    const arxivInCorpus = r.citedArxivId != null && corpusArxiv.has(r.citedArxivId);
    if (s2InCorpus || arxivInCorpus) continue;
    const key = r.citedS2Id ?? r.citedArxivId ?? null;
    if (key == null) continue;
    if (!grouped.has(key)) {
      grouped.set(key, {
        citedS2Id: r.citedS2Id,
        citedArxivId: r.citedArxivId,
        citedTitle: r.citedTitle,
        citedYear: r.citedYear,
        citedCitationCount: r.citedCitationCount,
        citedOpenAccessPdfUrl: r.citedOpenAccessPdfUrl,
        pids: new Set(),
      });
    }
    const e = grouped.get(key)!;
    e.pids.add(r.paperId);
    if (e.citedTitle == null && r.citedTitle != null) e.citedTitle = r.citedTitle;
    if (e.citedYear == null && r.citedYear != null) e.citedYear = r.citedYear;
    if (e.citedCitationCount == null && r.citedCitationCount != null) e.citedCitationCount = r.citedCitationCount;
    if (e.citedOpenAccessPdfUrl == null && r.citedOpenAccessPdfUrl != null) e.citedOpenAccessPdfUrl = r.citedOpenAccessPdfUrl;
  }

  return [...grouped.values()]
    .map((e) => ({
      citedS2Id: e.citedS2Id,
      citedArxivId: e.citedArxivId,
      citedTitle: e.citedTitle,
      citedYear: e.citedYear,
      citedOpenAccessPdfUrl: e.citedOpenAccessPdfUrl,
      citers: e.pids.size,
    }))
    .sort((a, b) => b.citers - a.citers || (b.citedYear ?? -1) - (a.citedYear ?? -1) || cmpStr(a.citedTitle ?? "", b.citedTitle ?? ""))
    .slice(0, limit);
}

// ── 개념 렌즈(/concepts) — E-3 §4 ──────────────────────────────────────────

export type ConceptListItem = {
  methodId: string;
  slug: string;
  name: string;
  count: number; // 내 서재에서 이 메서드를 쓴 논문 수(distinct)
  introducedYear: number | null;
  imageUrl: string | null;
};

/**
 * 목록 규칙: 내 서재에서 **1편 이상** 논문이 쓴 활성 개념. 문턱이 2였던 것은 구 "자동 실체화"
 * 규칙(E-3 §4)인데, 개념 자동 승인(2026-09-20 §2.1)이 들어오면서 1편 개념이 예외가 아니라 정상
 * 상태가 됐다 — /concepts는 그 개념들을 절 끝 "1편 개념" 접힘 줄로 보인다(conceptListByAnchor — 모집단이 같다).
 * merged·discarded는 제외한다(링크는 병합이 옮기지만, 경합·폐기 잔존 행이 목록에 서면 dead pointer다).
 * 편수 내림 → 이름 오름(결정론). 색·이미지는 methods 원본.
 */
export async function conceptList(db: Db): Promise<ConceptListItem[]> {
  const rows = await db
    .select({
      methodId: methods.id,
      slug: methods.slug,
      name: methods.name,
      introducedYear: methods.introducedYear,
      imageUrl: methods.imageUrl,
      n: sql<number>`count(distinct ${paperMethods.paperId})`,
    })
    .from(methods)
    .innerJoin(paperMethods, eq(paperMethods.methodId, methods.id))
    .where(eq(methods.status, "active"))
    .groupBy(methods.id, methods.slug, methods.name, methods.introducedYear, methods.imageUrl)
    .having(sql`count(distinct ${paperMethods.paperId}) >= 1`);

  return rows
    .map((r) => ({
      methodId: r.methodId,
      slug: r.slug,
      name: r.name,
      count: Number(r.n),
      introducedYear: r.introducedYear,
      imageUrl: r.imageUrl,
    }))
    .sort((a, b) => b.count - a.count || cmpStr(a.name, b.name));
}

export type ConceptAnchorRow = {
  methodId: string;
  slug: string;
  name: string;
  paperCount: number; // conceptList의 count와 같은 술어(링크 논문 distinct)
  /** 앵커 인덱스(view.anchors 순 = position 순)별 비율 — 분모는 링크 논문 **전체**라 합이 1보다 작으면 나머지가 잔여다. 앵커 0이면 []. */
  anchorShare: number[];
  /** 링크 논문 1순위 앵커의 최빈값(동률은 position 작은 쪽). 앵커 있는 논문이 0이면 null = 잔여 절. */
  anchorId: string | null;
  years: [number, number] | null; // 링크 논문 연도 [최소, 최대] — 연도 없는 논문은 건너뛴다
  /** 공통 개념(GENERIC_SHARE 이상)이면 true — 앵커 절 대신 맨 앞 "공통" 절에 선다. anchorId는 그래도 최빈 앵커를 담는다. */
  common: boolean;
  /** 최빈 앵커 안에서 가장 최근 논문(잔여·공통이면 전체에서). 연도 desc → publicationDate desc → id asc. */
  topPaper: { id: string; title: string | null; year: number | null } | null;
};

/** 공통 절 키 — /concepts?anchor=common. 앵커 id(uuid)·RESIDUAL_ANCHOR.key와 겹치지 않는다. */
export const COMMON_CONCEPTS_KEY = "common";

export type ConceptAnchorSection = {
  key: string;             // anchorId | COMMON_CONCEPTS_KEY | RESIDUAL_ANCHOR.key — /concepts?anchor= 필터 값·React key(R17)
  kind: "common" | "anchor" | "residual";
  anchorId: string | null;
  name: string;
  hue: string;
  conceptCount: number;
  paperCount: number;      // 절 안 개념들의 링크 논문 합집합(distinct — /tasks 절 편수와 같은 술어, 한 논문이 개념 둘이어도 1)
  singleCount: number;     // 1편 개념 수(화면에서 접힌 줄)
  concepts: ConceptAnchorRow[]; // 편수 desc → 이름(cmpStr) — 1편 개념 포함
};

export type ConceptsByAnchor = {
  anchors: { id: string; name: string; hue: string }[]; // anchorShare 인덱스 → 이름·색
  sections: ConceptAnchorSection[];
  /** common + anchored + residual = total · papers = 링크 논문 distinct(앵커 레일 비율 바의 분모). */
  summary: { total: number; multi: number; common: number; anchored: number; residual: number; papers: number };
};

/**
 * /concepts 목록(앵커 절 + 밀도 있는 행). 모집단은 conceptList와 같다(활성 개념 · 링크 1편 이상).
 * 소속은 논문 단위(loadPaperAnchors — 요청당 1회, view로 받으면 재사용)라 개념은 링크 논문 1순위 앵커의 최빈값으로 한 절에 선다.
 * 절 = 공통 절(맨 앞) → 앵커 position 순(개념 0인 절 생략) → 잔여 꼬리. 1편 개념도 concepts에 남는다(화면이 접는다).
 * 공통 = 승격 제안의 범용 규칙(GENERIC_SHARE, proposals.ts isGeneric) 그대로: 벡터 보유 링크 논문 수 / view.paperCount ≥ 문턱.
 * 분자·분모가 같은 모집단(벡터 보유)이다. Transformer·Adam처럼 서재 어디에나 붙는 개념이 최대 앵커 절에 쏠리는 것을 막는다.
 */
export async function conceptListByAnchor(db: Db, view?: AnchorsView): Promise<ConceptsByAnchor> {
  const [rows, v] = await Promise.all([
    db
      .select({
        methodId: methods.id,
        slug: methods.slug,
        name: methods.name,
        paperId: papers.id,
        title: papers.title,
        publicationDate: papers.publicationDate,
      })
      .from(paperMethods)
      .innerJoin(methods, eq(methods.id, paperMethods.methodId))
      .innerJoin(papers, eq(papers.id, paperMethods.paperId))
      .where(eq(methods.status, "active")),
    view ? Promise.resolve(view) : loadPaperAnchors(db),
  ]);
  const anchorIdx = new Map(v.anchors.map((a, i) => [a.id, i] as const));

  type P = { id: string; title: string | null; date: string | null; year: number | null; k: number | undefined; vec: boolean };
  const byConcept = new Map<string, { methodId: string; slug: string; name: string; papers: Map<string, P> }>();
  for (const r of rows) {
    let c = byConcept.get(r.methodId);
    if (!c) byConcept.set(r.methodId, (c = { methodId: r.methodId, slug: r.slug, name: r.name, papers: new Map() }));
    const aid = paperAnchorOf(v, r.paperId).anchorId;
    c.papers.set(r.paperId, {
      id: r.paperId, title: r.title, date: r.publicationDate, year: yearOf(r.publicationDate),
      k: aid == null ? undefined : anchorIdx.get(aid),
      vec: v.byPaper.has(r.paperId),
    });
  }

  const recent = (a: P, b: P) =>
    (b.year ?? -Infinity) - (a.year ?? -Infinity) || cmpStr(b.date ?? "", a.date ?? "") || cmpStr(a.id, b.id);

  const isCommon = (vecCount: number) => v.paperCount > 0 && vecCount / v.paperCount >= GENERIC_SHARE;
  const items: (ConceptAnchorRow & { k: number | null; paperIds: string[] })[] = [...byConcept.values()].map((c) => {
    const ps = [...c.papers.values()];
    const counts = v.anchors.map(() => 0);
    for (const p of ps) if (p.k !== undefined) counts[p.k]++;
    let k: number | null = null;
    for (let i = 0; i < counts.length; i++) if (counts[i] > 0 && (k === null || counts[i] > counts[k])) k = i;
    const ys = ps.flatMap((p) => (p.year == null ? [] : [p.year]));
    const common = isCommon(ps.filter((p) => p.vec).length);
    const pool = k === null || common ? ps : ps.filter((p) => p.k === k);
    const top = [...pool].sort(recent)[0];
    return {
      methodId: c.methodId, slug: c.slug, name: c.name, paperCount: ps.length,
      anchorShare: counts.map((n) => n / ps.length),
      anchorId: k === null ? null : v.anchors[k].id,
      years: ys.length === 0 ? null : [Math.min(...ys), Math.max(...ys)],
      common,
      topPaper: top ? { id: top.id, title: top.title, year: top.year } : null,
      k,
      paperIds: ps.map((p) => p.id),
    };
  });

  // 절 순서 값: 공통 −1 → 앵커 인덱스 → 잔여 anchors.length
  const groups = new Map<number, { rows: ConceptAnchorRow[]; papers: Set<string> }>();
  for (const { k, paperIds, ...row } of items) {
    const o = row.common ? -1 : k === null ? v.anchors.length : k;
    let g = groups.get(o);
    if (!g) groups.set(o, (g = { rows: [], papers: new Set() }));
    g.rows.push(row);
    for (const id of paperIds) g.papers.add(id);
  }
  const sections: ConceptAnchorSection[] = [...groups.entries()]
    .sort(([x], [y]) => x - y)
    .map(([o, { rows: list, papers: sectionPapers }]) => {
      const a = o >= 0 && o < v.anchors.length ? v.anchors[o] : null;
      const concepts = list.sort((x, y) => y.paperCount - x.paperCount || cmpStr(x.name, y.name));
      const head = o === -1
        ? { key: COMMON_CONCEPTS_KEY, kind: "common" as const, anchorId: null, name: "공통 개념", hue: RESIDUAL_ANCHOR.hue }
        : a
          ? { key: a.id, kind: "anchor" as const, anchorId: a.id, name: a.name, hue: a.hue }
          : { key: RESIDUAL_ANCHOR.key, kind: "residual" as const, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };
      return {
        ...head,
        conceptCount: concepts.length,
        paperCount: sectionPapers.size,
        singleCount: concepts.filter((c) => c.paperCount === 1).length,
        concepts,
      };
    });

  const common = items.filter((c) => c.common).length;
  const anchored = items.filter((c) => !c.common && c.anchorId !== null).length;
  return {
    anchors: v.anchors.map((a) => ({ id: a.id, name: a.name, hue: a.hue })),
    sections,
    summary: {
      total: items.length,
      multi: items.filter((c) => c.paperCount >= 2).length,
      common,
      anchored,
      residual: items.length - common - anchored,
      papers: new Set(items.flatMap((c) => c.paperIds)).size,
    },
  };
}

/**
 * related 절의 slug 링크를 **렌더 시점에** 풀기 위한 어휘집(코디네이터 판정 (a)) — 활성 개념 slug 전량.
 * conceptList와 모집단이 다른 것이 의도다: 저쪽은 "목록에 세울 개념"(링크 1편 이상)이고 여기는
 * "링크를 걸어도 페이지가 열리는 개념"이라 링크 편수를 묻지 않는다. merged·discarded는 페이지가
 * 리다이렉트·404라 빠진다.
 */
export async function activeConceptSlugs(db: Db): Promise<Set<string>> {
  const rows = await db.select({ slug: methods.slug }).from(methods).where(eq(methods.status, "active"));
  return new Set(rows.map((r) => r.slug));
}

/** source는 [자동 링크 빼기]의 술어다 — note_auto 행만 개념 페이지에서 뺄 수 있다(§5 여정 이관).
 *  컬럼 enum을 그대로 좁혀 둔다: string이면 화면의 `source === "note_auto"` 오타가 컴파일을 통과해
 *  버튼이 조용히 사라진다(paper_methods.source에 값이 늘면 여기가 tsc에서 갈라진다). */
export type ConceptUsageRow = {
  id: string; title: string | null; year: string | null;
  source: (typeof paperMethods.$inferSelect)["source"];
};

export type ConceptDetail = {
  methodId: string;
  slug: string;
  name: string;
  fullName: string | null;
  // 정의 두 층의 결과(우리 층 우선·CWC 폴백) + 출처. 소비처는 저장소를 직접 읽지 않는다.
  description: ResolvedDescription;
  introducedYear: number | null;
  imageUrl: string | null;
  sourcePaperArxivId: string | null;
  sourcePaperId: string | null; // 코퍼스 매칭 시 허브 링크용(밖이면 null → arXiv 링크+수집)
  usage: ConceptUsageRow[]; // 내 서재 사용 논문 타임라인(연도순)
  aliases: string[];                 // 헤더 별칭 줄(병합이 흡수한 표기 포함)
  status: (typeof methods.$inferSelect)["status"];
  /** status='merged'일 때 흡수한 개념의 slug — 페이지가 여기로 redirect한다(§3.3). 못 풀면 null. */
  mergedIntoSlug: string | null;
};

/**
 * 개념 상세: 정의 마크다운·도입 논문·내 서재 사용 타임라인.
 * slug 미존재 시 null. sourcePaperArxivId가 코퍼스 논문과 매칭되면 sourcePaperId를 채운다.
 */
export async function conceptDetail(db: Db, slug: string): Promise<ConceptDetail | null> {
  const [method] = await db.select().from(methods).where(eq(methods.slug, slug));
  if (!method) return null;

  // 도입 논문 코퍼스 매칭(arxivId) — 있으면 허브 링크, 없으면 arXiv 외부 링크+수집 버튼.
  let sourcePaperId: string | null = null;
  if (method.sourcePaperArxivId) {
    const [srcPaper] = await db
      .select({ id: papers.id })
      .from(papers)
      .where(eq(papers.arxivId, method.sourcePaperArxivId))
      .limit(1);
    sourcePaperId = srcPaper?.id ?? null;
  }

  // 내 서재 사용 논문 타임라인(연도 오름 nulls last → 제목 오름).
  const usageRows = await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate, source: paperMethods.source })
    .from(paperMethods)
    .innerJoin(papers, eq(papers.id, paperMethods.paperId))
    .where(eq(paperMethods.methodId, method.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const usage: ConceptUsageRow[] = usageRows.map((p) => ({
    id: p.id,
    title: p.title,
    year: yearStr(p.publicationDate),
    source: p.source,
  }));

  // 우리 층은 절 저장소에서 온다 — taskDetail과 같은 계약.
  const sections = await loadEntitySections(db, "method", [method.id]);

  // 흡수 대상 slug — merged 행에서만 의미가 있어 그때만 한 번 더 읽는다(정상 경로엔 1행 추가 조회 없음).
  let mergedIntoSlug: string | null = null;
  if (method.status === "merged" && method.mergedIntoId != null) {
    const [into] = await db.select({ slug: methods.slug }).from(methods)
      .where(eq(methods.id, method.mergedIntoId)).limit(1);
    mergedIntoSlug = into?.slug ?? null;
  }

  return {
    methodId: method.id,
    slug: method.slug,
    name: method.name,
    fullName: method.fullName,
    description: descriptionFromSections(method, sections.get(method.id)),
    introducedYear: method.introducedYear,
    imageUrl: method.imageUrl,
    sourcePaperArxivId: method.sourcePaperArxivId,
    sourcePaperId,
    usage,
    aliases: method.aliases,
    status: method.status,
    mergedIntoSlug,
  };
}

// ── 벤치마크 렌즈(/benchmarks) — 벤치마크 플랜 Task 6 ─────────────────────────
// 위 함수들은 동결 — 여기부터는 신규 추가만(플랜 Files 제약). 목록은 tasks 목록의 행 문법
// (이름·편수·대표작), 상세는 conceptDetail 동형 + 정체성 재료(links·hfId·aliases)다.

export type BenchmarkListItem = {
  benchmarkId: string;
  slug: string;
  name: string;
  count: number; // 내 서재에서 이 벤치마크를 쓴 논문 수(distinct)
  topTitle: string | null; // 대표작(피인용 최대 1편 제목 — taskTree와 같은 결정론)
} & Omit<AnchorDistFields, "dominantKey"> & {
  /** 주 앵커 키(anchorId | residual). 0편 벤치마크는 null — 분포가 없어 레일 칩·필터 밖("전체"에만 — /venues 미게재 행과 같은 규칙). */
  dominantKey: string | null;
}; // 앵커 분포 레일(2단계) — 링크 논문(paper_benchmarks) 기준

/**
 * active 벤치마크 전량(0편 포함), 편수 내림 → 이름 오름.
 * 개념(2편+ 자동 실체화)과 다른 판단: benchmarks 테이블 자체가 이미 실체화된 카탈로그(시드·승인만
 * 행을 만든다)라 임계가 없고, 시드 직후 링크가 아직 안 붙은 벤치마크를 숨기면 카탈로그가 화면에서
 * 통째로 사라진다. merged 잔존 행만 제외(병합의 흔적 보존용이지 목록 대상이 아니다).
 */
export async function benchmarkList(db: Db, view?: AnchorsView): Promise<BenchmarkListItem[]> {
  const v = view ?? (await loadPaperAnchors(db));
  const rows = await db
    .select({ benchmarkId: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name })
    .from(benchmarks)
    .where(eq(benchmarks.status, "active"));

  // 편수·대표작은 링크 전량을 한 번에 끌어와 메모리 집계(taskTree와 같은 방식 — N+1 금지).
  const linkRows = await db
    .select({
      benchmarkId: paperBenchmarks.benchmarkId,
      paperId: papers.id,
      citationCount: papers.citationCount,
      title: papers.title,
      publicationDate: papers.publicationDate,
    })
    .from(paperBenchmarks)
    .innerJoin(papers, eq(papers.id, paperBenchmarks.paperId));
  type Agg = { papers: Set<string>; years: (number | null)[]; top: { cc: number; title: string | null } | null };
  const agg = new Map<string, Agg>();
  for (const r of linkRows) {
    let a = agg.get(r.benchmarkId);
    if (!a) {
      a = { papers: new Set(), years: [], top: null };
      agg.set(r.benchmarkId, a);
    }
    a.papers.add(r.paperId);
    a.years.push(yearOf(r.publicationDate));
    const cc = r.citationCount ?? -1;
    // 대표작 = 피인용 최대(동률은 제목 오름 — taskTree와 같은 결정론)
    if (a.top == null || cc > a.top.cc || (cc === a.top.cc && (r.title ?? "") < (a.top.title ?? ""))) {
      a.top = { cc, title: r.title };
    }
  }

  return rows
    .map((b) => {
      const a = agg.get(b.benchmarkId);
      const dist = anchorDistFields(a?.papers ?? [], a?.years ?? [], v);
      return {
        benchmarkId: b.benchmarkId,
        slug: b.slug,
        name: b.name,
        count: a?.papers.size ?? 0,
        topTitle: a?.top?.title ?? null,
        ...dist,
        dominantKey: a == null || a.papers.size === 0 ? null : dist.dominantKey, // 0편 = 분포 밖
      };
    })
    .sort((a, b) => b.count - a.count || cmpStr(a.name, b.name));
}

export type BenchmarkUsageRow = { id: string; title: string | null; year: string | null };

/** links 한 항목 — 어휘·형태의 SSOT는 schema의 $type(← BENCHMARK_LINK_KINDS)이고 여기서 파생만 한다. */
export type BenchmarkLinkRow = NonNullable<(typeof benchmarks.$inferSelect)["links"]>[number];

export type BenchmarkDetail = {
  benchmarkId: string;
  slug: string;
  name: string;
  aliases: string[];
  hfId: string | null;
  /** 원본 링크 카드 재료. DB 계약(schema.ts 주석): null | 비어 있지 않은 배열 뿐 — null이면 블록 생략. */
  links: BenchmarkLinkRow[] | null;
  // 벤치마크엔 CWC 원천 설명 층이 없다(loadCwcDescription benchmark 즉답 null과 같은 사실) —
  // description은 우리 층(definition 절)만으로 풀리고, 절이 없으면 { null, null }이다.
  description: ResolvedDescription;
  usage: BenchmarkUsageRow[]; // 내 서재 사용 논문 타임라인(연도순 — conceptDetail.usage 동형)
};

/**
 * 벤치마크 상세: 정체성(이름·aliases·hfId)·링크 카드·정의(절)·사용 타임라인.
 * slug 미존재 시 null(page가 notFound 처리). status를 걸지 않는 이유: merged 잔존 행의 slug가
 * 이력·피드에 남아 있어(hard delete 없음 — entity-history.ts 주석) 상세까지 걸면 그 링크가 404가 된다.
 */
export async function benchmarkDetail(db: Db, slug: string): Promise<BenchmarkDetail | null> {
  const [bench] = await db.select().from(benchmarks).where(eq(benchmarks.slug, slug));
  if (!bench) return null;

  // 내 서재 사용 논문 타임라인(연도 오름 nulls last → 제목 오름) — conceptDetail.usage와 같은 정렬.
  const usageRows = await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate })
    .from(paperBenchmarks)
    .innerJoin(papers, eq(papers.id, paperBenchmarks.paperId))
    .where(eq(paperBenchmarks.benchmarkId, bench.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const usage: BenchmarkUsageRow[] = usageRows.map((p) => ({
    id: p.id,
    title: p.title,
    year: yearStr(p.publicationDate),
  }));

  // 우리 층은 절 저장소에서 온다 — taskDetail·conceptDetail과 같은 계약. CWC 층이 없어
  // description:null을 넘긴다(descriptionFromSections가 curated 없음 → { null, null }로 정직하게 답한다).
  const sections = await loadEntitySections(db, "benchmark", [bench.id]);

  return {
    benchmarkId: bench.id,
    slug: bench.slug,
    name: bench.name,
    aliases: bench.aliases,
    hfId: bench.hfId,
    links: bench.links,
    description: descriptionFromSections({ description: null }, sections.get(bench.id)),
    usage,
  };
}

// ── 저자 렌즈(/authors) — 저자 스펙 §9 ──────────────────────────────────────
// 위 함수들은 동결(`:419` 경계 — 벤치마크 블록까지 포함) — 여기부터는 신규 추가만. 목록은 "프로필 저자
// (서재 3편+)" 표 재료, 상세는 benchmarkDetail 동형 + 정체성·프로필 층(K 소유 컬럼을 **읽기만**) +
// 서재 밖 논문 표 2개. "서재 보유"는 저장하지 않고 렌더 시 inArray 1쿼리 조인(페이지 = 뷰 — 스펙 §9 ⑦).
// computeOverlap(K 수출·순수)을 여기서 부르는 이유: 검증기 evidence의 k/N과 화면의 k/N이 한 함수여야
// 사용자가 원장의 "겹침 2/3"와 페이지의 숫자를 대조할 수 있다(라벨 단일 원천과 같은 판단).

export type AuthorListItem = {
  authorId: string;
  slug: string;
  name: string;
  libraryPaperCount: number; // paper_authors 행 수(서재 편수 — AUTHOR_ENTITY_MIN_PAPERS 이상만)
  hIndex: number | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"];
  verifyAttempts: number;
  /** entity_revisions(kind author, actor llm) 최신 createdAt — no_change 포함(검토는 검토다). 없으면 null. */
  lastReviewedAt: Date | null;
  refreshRequestedAt: Date | null;
} & AnchorDistFields; // 앵커 분포 레일(2단계) — 서재 논문(paper_authors) 기준

/**
 * 서재 3편+ 저자 전량(AUTHOR_ENTITY_MIN_PAPERS — 검증기 select 버킷 3의 같은 임계), 편수 내림 → 이름 오름.
 * 첫 소진(30명×4회) 진행이 이 표에서 보인다(배지·마지막 갱신·요청 점).
 */
export async function authorList(db: Db, view?: AnchorsView): Promise<AuthorListItem[]> {
  const v = view ?? (await loadPaperAnchors(db));
  const rows = await db
    .select({
      authorId: authors.id, slug: authors.slug, name: authors.name, hIndex: authors.hIndex,
      identityVerdict: authors.identityVerdict, verifyAttempts: authors.verifyAttempts,
      refreshRequestedAt: authors.profileRefreshRequestedAt,
      n: sql<number>`count(${paperAuthors.paperId})`,
    })
    .from(authors)
    .innerJoin(paperAuthors, eq(paperAuthors.authorId, authors.id))
    .groupBy(authors.id, authors.slug, authors.name, authors.hIndex, authors.identityVerdict, authors.verifyAttempts, authors.profileRefreshRequestedAt)
    .having(sql`count(${paperAuthors.paperId}) >= ${AUTHOR_ENTITY_MIN_PAPERS}`);

  // 최신 llm 검토 시각 — 저자 kind 행 전량을 createdAt 내림으로 끌어와 entityId별 첫 행(TS 집계, N+1 금지).
  // max() 대신 정렬+첫 행인 이유: sql<Date> 원시 집계는 드라이버가 Date로 안 풀어 줄 수 있어(문자열) 화면
  // fmtAbs가 깨진다 — 컬럼 select는 drizzle이 timestamp를 Date로 준다.
  const reviewRows = await db
    .select({ entityId: entityRevisions.entityId, createdAt: entityRevisions.createdAt })
    .from(entityRevisions)
    .where(and(eq(entityRevisions.entityKind, "author"), eq(entityRevisions.actor, "llm")))
    .orderBy(desc(entityRevisions.createdAt));
  const lastReviewed = new Map<string, Date>();
  for (const r of reviewRows) if (!lastReviewed.has(r.entityId)) lastReviewed.set(r.entityId, r.createdAt);

  // 앵커 분포 재료 — 문턱 통과 저자의 서재 논문 id·연도(추가 질의 1회, 저자 수만큼 inArray).
  const ids = rows.map((r) => r.authorId);
  const linkRows = ids.length === 0 ? [] : await db
    .select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, publicationDate: papers.publicationDate })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(inArray(paperAuthors.authorId, ids));
  const linked = new Map<string, { papers: string[]; years: (number | null)[] }>();
  for (const l of linkRows) {
    let e = linked.get(l.authorId);
    if (!e) linked.set(l.authorId, (e = { papers: [], years: [] }));
    e.papers.push(l.paperId);
    e.years.push(yearOf(l.publicationDate));
  }

  return rows
    .map((r) => ({
      authorId: r.authorId, slug: r.slug, name: r.name, libraryPaperCount: Number(r.n), hIndex: r.hIndex,
      identityVerdict: r.identityVerdict, verifyAttempts: r.verifyAttempts,
      lastReviewedAt: lastReviewed.get(r.authorId) ?? null, refreshRequestedAt: r.refreshRequestedAt,
      ...anchorDistFields(linked.get(r.authorId)?.papers ?? [], linked.get(r.authorId)?.years ?? [], v),
    }))
    .sort((a, b) => b.libraryPaperCount - a.libraryPaperCount || cmpStr(a.name, b.name));
}

export type AuthorLibraryPaperRow = {
  id: string;
  title: string | null;
  year: string | null;
  position: number; // paper_authors.position(0-base)
  authorCount: number; // 그 논문의 paper_authors 행 수(자기 포함) — 순번 라벨(1저자/말미/공저) 재료
  affiliation: string | null; // paper_authors.affiliation — 그 논문 첫 쪽에 이 저자로 적힌 첫 소속(기관 스펙 §15.1)
  coauthors: { authorId: string; slug: string; name: string }[]; // position 순, 자기 제외 → /authors/[slug] 칩
};

/** 스냅샷 한 편 + 렌더 시 조인한 "서재 보유"(papers.id) + 두 표 겹침 마커(결정 4 — 양쪽 표시). */
export type AuthorOutsidePaperRow = AuthorPaperSnap & {
  inLibraryPaperId: string | null;
  inTopCited: boolean;
  inRecent: boolean;
};

export type AuthorIdentityRevisionRow = typeof authorIdentityRevisions.$inferSelect;

export type AuthorDetail = {
  authorId: string;
  slug: string;
  name: string;
  aliases: string[];
  /** 다른 표기와 그 이름으로 적힌 서재 논문 수(저자 스펙 §17.3 — src/authors/aliases.ts loadAuthorVariants) */
  variants: AuthorVariant[];
  s2AuthorId: string | null;
  s2IdAliases: string[];
  hIndex: number | null;
  paperCount: number | null;
  citationCount: number | null;
  authorFetchedAt: Date | null;
  s2Affiliations: string[]; // S2 프로필 소속 — 저자가 S2에 적은 날짜 없는 값, 표시만(기관 스펙 §15.1)
  s2Homepage: string | null;
  currentAffiliation: string | null; // LLM 확인 현 소속(provenance 'llm' — 저자 검증)
  latestPaperAffiliation: string | null; // 최신 서재 논문의 paper_authors.affiliation — 그 논문 첫 쪽에 이 저자로 적힌 첫 소속(기관 스펙 §15.1)
  links: AuthorLink[] | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"];
  identityCheckedAt: Date | null;
  verifyAttempts: number;
  profileRefreshRequestedAt: Date | null;
  profileSnapshot: AuthorProfileSnapshot | null;
  profileSnapshotAtRefresh: AuthorProfileSnapshot | null;
  description: ResolvedDescription; // 우리 층(definition 절)만 — 저자엔 CWC 층이 없다(벤치마크 동형)
  sections: EntitySectionEntry; // 페이지가 loadEntityHistory에 그대로 넘긴다(이중 로드 회피)
  libraryPapers: AuthorLibraryPaperRow[]; // 연도 오름 nulls last → 제목 오름
  outside: { topCited: AuthorOutsidePaperRow[]; recent: AuthorOutsidePaperRow[] } | null; // 스냅샷 없으면 null
  overlap: { k: number; n: number; undecidable: boolean } | null; // computeOverlap — 스냅샷 없으면 null
  identityRevisions: AuthorIdentityRevisionRow[]; // 원장 최신순
  runnerActiveSinceRequest: boolean; // 상태기 running 재료(author-refresh-state.ts 도크)
  /** 소속 raw(aliasKey) → 기관 — **접힌 것만**(기관 스펙 §8). 헤더·타임라인이 이 표로만 링크한다. 원천은 논문 첫 쪽 소속과
   *  current_affiliation뿐이다 — S2 프로필 값(s2Affiliations)은 날짜 없는 저자 입력이라 기관 링크가 아니다(§15.6 — 헤더가 평문으로 보인다). */
  affiliationInstitutions: Record<string, { slug: string; name: string }>;
};

/**
 * 저자 상세: slug 미존재 시 null(page가 notFound 처리). identity_verdict를 걸지 않는다 — ambiguous·reverted
 * 저자도 페이지가 있어야 수동 S2 id 지정·재검증 버튼(§5.3)이 설 자리가 있다.
 */
export async function authorDetail(db: Db, slug: string): Promise<AuthorDetail | null> {
  const [a] = await db.select().from(authors).where(eq(authors.slug, slug));
  if (!a) return null;

  // ⑥ 서재 논문 타임라인(연도 오름 nulls last → 제목 오름 — conceptDetail.usage와 같은 정렬) + 이 저자의 순번·소속.
  const libRows = await db
    .select({
      id: papers.id, title: papers.title, publicationDate: papers.publicationDate,
      s2Id: papers.s2Id, arxivId: papers.arxivId,
      position: paperAuthors.position, affiliation: paperAuthors.affiliation,
    })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(eq(paperAuthors.authorId, a.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const paperIds = libRows.map((r) => r.id);

  // 공저자 전량 1쿼리(inArray — N+1 금지) → paperId별 position 순. authorCount는 자기 포함 행 수.
  const coRows = paperIds.length === 0
    ? []
    : await db
        .select({ paperId: paperAuthors.paperId, authorId: authors.id, slug: authors.slug, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
        .where(inArray(paperAuthors.paperId, paperIds))
        .orderBy(asc(paperAuthors.position));
  const coByPaper = new Map<string, AuthorLibraryPaperRow["coauthors"]>();
  const countByPaper = new Map<string, number>();
  for (const c of coRows) {
    countByPaper.set(c.paperId, (countByPaper.get(c.paperId) ?? 0) + 1);
    if (c.authorId === a.id) continue; // 자기 자신은 칩이 아니다
    const list = coByPaper.get(c.paperId) ?? [];
    list.push({ authorId: c.authorId, slug: c.slug, name: c.name });
    coByPaper.set(c.paperId, list);
  }
  const libraryPapers: AuthorLibraryPaperRow[] = libRows.map((r) => ({
    id: r.id, title: r.title, year: yearStr(r.publicationDate),
    position: r.position, authorCount: countByPaper.get(r.id) ?? 1,
    affiliation: r.affiliation, coauthors: coByPaper.get(r.id) ?? [],
  }));

  // 논문 첫 쪽 소속 — 최신(publicationDate 최대) 서재 논문의 paper_authors.affiliation(그 논문 첫 쪽에 이 저자로 적힌 첫 소속 —
  // 기관 스펙 §15.1 · null 제외). 날짜 없는 논문은 뒤로.
  const latestPaperAffiliation = libRows
    .filter((r) => r.affiliation != null)
    .sort((x, y) => cmpStr(y.publicationDate ?? "", x.publicationDate ?? ""))[0]?.affiliation ?? null;

  // ⑦ 서재 밖 논문 — "서재 보유"는 저장하지 않고 렌더 시 papers.s2Id/arxivId inArray 1쿼리 조인.
  // or(inArray([]))가 sql`false`로 접히는 것은 drizzle 0.45 동작(entity-description.ts:100 주석)이라 안전하지만,
  // 둘 다 빈 목록이면 왕복 자체를 아낀다.
  const snap = a.profileSnapshot;
  let outside: AuthorDetail["outside"] = null;
  if (snap != null) {
    const all = [...snap.topCited, ...snap.recent];
    const s2Ids = [...new Set(all.map((s) => s.s2Id))];
    const arxivIds = [...new Set(all.map((s) => s.arxivId).filter((x): x is string => x != null))];
    const held = all.length === 0
      ? []
      : await db
          .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
          .from(papers)
          .where(or(inArray(papers.s2Id, s2Ids), inArray(papers.arxivId, arxivIds)));
    const byS2 = new Map(held.filter((h) => h.s2Id != null).map((h) => [h.s2Id as string, h.id]));
    const byArxiv = new Map(held.filter((h) => h.arxivId != null).map((h) => [h.arxivId as string, h.id]));
    const topSet = new Set(snap.topCited.map((s) => s.s2Id));
    const recentSet = new Set(snap.recent.map((s) => s.s2Id));
    const decorate = (s: AuthorPaperSnap): AuthorOutsidePaperRow => ({
      ...s,
      inLibraryPaperId: byS2.get(s.s2Id) ?? (s.arxivId != null ? byArxiv.get(s.arxivId) : undefined) ?? null,
      inTopCited: topSet.has(s.s2Id),
      inRecent: recentSet.has(s.s2Id),
    });
    outside = { topCited: snap.topCited.map(decorate), recent: snap.recent.map(decorate) };
  }

  // ⑧ 겹침 k/N — 검증기와 같은 함수(T5 local-evidence). truncated면 undecidable.
  const overlap = snap == null ? null : computeOverlap(libRows.map((r) => ({ s2Id: r.s2Id, arxivId: r.arxivId })), snap);

  // 원장 최신순(§9 ⑧ — 화면은 reverted_by_id로 "되돌림" 배지·버튼 숨김 판정). 2차 열쇠 id desc는 되돌리기 API의
  // 스택 규율과 **같은 정렬**이다(identity-revert/logic.ts: created_at 동률이면 id 큰 쪽이 뒤 행): 한 트랜잭션이
  // 같은 now()로 두 행을 남기면(예: correct + profile_set) 이 키가 없을 때 화면의 "최신 되돌릴 수 있는 행"이
  // API가 요구하는 행과 엇갈려 409 NEWER_ROW_FIRST가 뜬다.
  const identityRevisions = await db
    .select()
    .from(authorIdentityRevisions)
    .where(eq(authorIdentityRevisions.authorId, a.id))
    .orderBy(desc(authorIdentityRevisions.createdAt), desc(authorIdentityRevisions.id));

  // 기관 사이클 §8: 소속 문자열 → 기관 링크. **접힌 raw만**(표기 원장이 정본 — 화면이 이름으로 추측하지 않는다).
  // loadAliasMap이 흡수처까지 해소하므로 흡수된 기관을 가리키는 raw는 흡수처 페이지로 간다.
  // 키는 aliasKey(D22) — 화면도 같은 키로 조회한다(raw.trim()을 화면에서 다시 적으면 규칙이 두 벌).
  // S2 프로필 값(a.s2Affiliations)은 넣지 않는다(§15.6): 날짜 없는 저자 입력이라 11-16 감사에서 그 값으로만 선 링크 215건(188명)이
  // 첫 쪽 소속과 달랐다(alex-tamkin — S2 "Stanford University" · 첫 쪽 Anthropic). 걸면 논문이 말하지 않는 소속을 단정한다.
  const aliasMap = await loadAliasMap(db);
  const rawList = [a.currentAffiliation, latestPaperAffiliation, ...libRows.map((r) => r.affiliation)]
    .filter((x): x is string => x != null)
    .map((x) => aliasKey(x));
  const instIds = [...new Set(rawList.map((r) => aliasMap.get(r)).filter((x): x is string => x != null))];
  const instRows = instIds.length === 0 ? [] : await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name })
    .from(institutions)
    .where(inArray(institutions.id, instIds));
  const instById = new Map(instRows.map((r) => [r.id, { slug: r.slug, name: r.name }]));
  const affiliationInstitutions: Record<string, { slug: string; name: string }> = {};
  for (const raw of rawList) {
    const id = aliasMap.get(raw);
    const meta = id != null ? instById.get(id) : undefined;
    if (meta) affiliationInstitutions[raw] = meta;
  }

  // 상태기 running(§7): 이 kind 검증 잡의 단위가 지금 도는 중 = 열린 verify.author 행(finished_at null). 데몬은
  // 단위를 시작할 때 그 시간 버킷 행을 열고 끝날 때 닫는다(Task 7 recordUnitStart/recordUnitEnd — 판정 R38).
  // 버킷은 시간당 1행이라 startedAt이 요청보다 앞설 수 있어 요청 시각과 비교하지 않는다. 구 이름 "notes" 행은
  // 은퇴 뒤 생기지 않는다(실행 구조 리뉴얼 Task 10). 필드 이름 runnerActiveSinceRequest는 그대로(소비처 6곳).
  let runnerActiveSinceRequest = false;
  if (a.profileRefreshRequestedAt != null) {
    const running = await db
      .select({ id: jobRuns.id })
      .from(jobRuns)
      .where(and(eq(jobRuns.job, "verify.author"), isNull(jobRuns.finishedAt)))
      .limit(1);
    runnerActiveSinceRequest = running.length > 0;
  }

  // 우리 층은 절 저장소에서 — benchmarkDetail과 같은 계약(CWC 층 없음 → description:null).
  const sections = (await loadEntitySections(db, "author", [a.id])).get(a.id) ?? {};

  return {
    authorId: a.id, slug: a.slug, name: a.name, aliases: a.aliases, variants: await loadAuthorVariants(db, a.id),
    s2AuthorId: a.s2AuthorId, s2IdAliases: a.s2IdAliases,
    hIndex: a.hIndex, paperCount: a.paperCount, citationCount: a.citationCount, authorFetchedAt: a.authorFetchedAt,
    s2Affiliations: a.s2Affiliations, s2Homepage: a.s2Homepage,
    currentAffiliation: a.currentAffiliation, latestPaperAffiliation,
    links: a.links,
    identityVerdict: a.identityVerdict, identityCheckedAt: a.identityCheckedAt, verifyAttempts: a.verifyAttempts,
    profileRefreshRequestedAt: a.profileRefreshRequestedAt,
    profileSnapshot: a.profileSnapshot, profileSnapshotAtRefresh: a.profileSnapshotAtRefresh,
    description: descriptionFromSections({ description: null }, sections),
    sections,
    libraryPapers, outside, overlap, identityRevisions, runnerActiveSinceRequest,
    affiliationInstitutions,
  };
}

// ── 기관 렌즈(/institutions) — 기관 스펙 §8 ────────────────────────────────
// 저자 블록과 같은 계약: 목록은 카드 재료, 상세는 9블록 재료를 **한 함수에서** 모아 페이지가 조립만 하게 한다.
// "저자 수"의 정의는 author-counts.ts 한 벌이다(목록·상세·스냅샷 공용): 이 기관에 링크된 논문의
// paper_authors.affiliations(배열 항목 전부 — 기관 후속 ⑤, 재구축과 같은 규칙)가 이 기관으로 접힌 distinct 저자
// (loadAliasMap이 흡수처까지 해소한다 — T3). authors.current_affiliation 층은 "지금 어디"라 편수와 축이 달라
// 합치지 않는다 — 상세 저자 표가 "→ 현재 X"로 따로 말하는 것이 그 층의 자리다.
// 원장 키는 T3 aliasKey 한 벌(D22) — 여기서 raw.trim()을 다시 적으면 키 규칙이 두 벌이 된다.

export type InstitutionListItem = {
  institutionId: string;
  slug: string;
  name: string;
  parentId: string | null; // 계열 맨 위(family.ts topOf — 자기 자신이면 null). "산하" 표시·"상위 있음" 타일
  parentSlug: string | null;
  parentName: string | null;
  /** 표시 편수 — 산하를 둔 계열 맨 위면 **계열 전체** distinct 편수(family.ts — 두 자식에 걸린 논문 1편), 아니면 그 기관의 링크 수.
   *  정렬·앵커 막대·연도 열(AnchorDistFields)·latestYear도 같은 논문 묶음이다 — 행의 숫자가 한 묶음을 말한다. */
  paperCount: number;
  /** 그 기관 자신의 paper_institutions 링크 수 — 산하를 둔 기관만 paperCount와 갈린다(카드 "계열 전체 · 직접 N편"). */
  directPaperCount: number;
  /** 산하 기관 수(계열 맨 위일 때 — family.ts childrenOf). 0 = 잎이거나 산하 없는 기관 */
  childCount: number;
  authorCount: number; // 그 기관 자신 소속 저자(링크 논문 기준 — author-counts.ts)
  latestYear: string | null;
  profileCheckedAt: Date | null;
  refreshRequestedAt: Date | null;
  verifyAttempts: number;
} & AnchorDistFields; // 앵커 분포 레일(2단계) — 링크 논문(paper_institutions) 기준

/*
 * 기관 쪽 동률 가르기 — `cmpStr`(@/lib/cmp — UTF-16 코드유닛 비교, 로케일 비교 아님). 기관 사이클은
 * 이 규율 한 벌로 통일한다(T7 최종 리뷰 이월; 기관 상세 저자표도 감사 A68에서 합류):
 * 오간 사람 묶음(entity-map/moves)·궤적(trajectory)·선별(select)·프롬프트가 이미 코드유닛이라, 목록만
 * 로케일에 기대면 러너가 보는 순서와 화면이 보는 순서가 ICU 로케일에 따라 갈린다. 이 파일의 다른 렌즈
 * (분야·개념·저자·벤치마크) 정렬도 감사 B6에서 같은 cmpStr로 합류했다.
 */

/** 흡수되지 않은 기관 전량, 편수(산하를 둔 기관은 계열 전체) 내림 → 이름 오름(코드유닛·결정론). 편수 0 기관도 준다 — 씨앗만 선 기관이
 *  목록에서 사라지면 승격 회차 뒤 "왜 안 보이나"를 화면이 답할 수 없다(페이지가 0편 묶음을 접어 둔다). */
export async function institutionList(db: Db, view?: AnchorsView): Promise<InstitutionListItem[]> {
  const v = view ?? (await loadPaperAnchors(db));
  const rows = await db.select().from(institutions);
  const byId = new Map(rows.map((r) => [r.id, r]));
  // 계열 한 규칙(family.ts) — 행 전량에서 그대로 세운다(목록은 마커 칸까지 읽으므로 loadInstitutionsById를 따로 부르지 않는다).
  const family = institutionFamily(new Map<string, InstitutionRow>(rows.map((r) => [r.id, r])));

  const linkRows = await db
    .select({ institutionId: paperInstitutions.institutionId, paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId));
  const dateOf = new Map(linkRows.map((l) => [l.paperId, l.publicationDate] as const));
  const sets = familyPaperSets(family, linkRows);
  // 한 기관 행의 논문 묶음 — 산하를 둔 맨 위면 계열 전체(distinct), 아니면 자기 링크. 편수·연도·앵커 분포가 같은 묶음을 센다.
  const shownOf = (id: string): Set<string> =>
    (family.isParent(id) ? sets.family.get(id) : undefined) ?? sets.direct.get(id) ?? new Set<string>();
  const paperAgg = new Map<string, { n: number; latest: string | null; papers: string[]; years: (number | null)[] }>();
  for (const r of rows) {
    const papersOfRow = [...shownOf(r.id)];
    if (papersOfRow.length === 0) continue;
    let latest: string | null = null;
    for (const p of papersOfRow) {
      const y = yearStr(dateOf.get(p));
      if (y != null && (latest == null || y > latest)) latest = y;
    }
    paperAgg.set(r.id, { n: papersOfRow.length, latest, papers: papersOfRow, years: papersOfRow.map((p) => yearOf(dateOf.get(p))) });
  }

  // 저자 수 — 상세·스냅샷과 한 정의(author-counts.ts institutionAuthorTotals — 감사 잔여: 목록이 따로 세던 것을 합류).
  // 그 기관에 **링크된 논문**의 paper_authors 행 중 affiliations가 이 기관으로 접히는 distinct 저자. 전 기관 한 번에(N×M 아님,
  // N+1 금지 — paper_authors 전량은 5천 행 규모(실측 §2)라 안전).
  const aliasMap = await loadAliasMap(db);
  const affRows = await db
    .select({ paperId: paperAuthors.paperId, authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations })
    .from(paperAuthors);
  // 저자 수는 그 기관 **자신의** 링크 논문 기준(계열 묶음이 아니다 — 저자 표·스냅샷과 같은 정의).
  const authorTotals = institutionAuthorTotals(affRows, aliasMap, sets.direct);

  return rows
    .filter((r) => r.mergedIntoId == null)
    .map((r) => {
      const top = family.topOf(r.id);
      const parent = top !== r.id ? byId.get(top) ?? null : null;
      const agg = paperAgg.get(r.id);
      return {
        institutionId: r.id, slug: r.slug, name: r.name,
        parentId: parent?.id ?? null, parentSlug: parent?.slug ?? null, parentName: parent?.name ?? null,
        paperCount: agg?.n ?? 0, directPaperCount: sets.direct.get(r.id)?.size ?? 0, childCount: family.childrenOf(r.id).length,
        authorCount: authorTotals.get(r.id) ?? 0, latestYear: agg?.latest ?? null,
        profileCheckedAt: r.profileCheckedAt, refreshRequestedAt: r.profileRefreshRequestedAt,
        verifyAttempts: r.verifyAttempts,
        ...anchorDistFields(agg?.papers ?? [], agg?.years ?? [], v),
      };
    })
    .sort((a, b) => b.paperCount - a.paperCount || cmpStr(a.name, b.name));
}

/** 승격 회차 진행 한 줄(스펙 §11 운영 — "pending 수 실측"을 화면이 답한다). 상한은 schema 상수(D21).
 *  "3회 실패"(failed) = 인박스 소속 표기 흐름의 대기 aliasesAwaitingUser 한 벌(verify/institution/select — 쓰이지 않는 옛 표기 제외, 인박스 alias 수와
 *  같은 수, 2026-10-04 최종 리뷰 S5). 화면은 이 숫자를 그 흐름으로 잇는다.
 *  "기관 아님" = LLM 판정(llm·null) + 사람 판정(manual·null 중 원장 최신 행이 actor user·action skip — 2026-10-04 인박스 alias
 *  흐름의 3번 행동). 되돌려 미귀속이 된 manual·null(최신 행이 revert)은 원장으로 갈라 세지 않는다. */
export async function institutionAliasSummary(db: Db): Promise<{ pending: number; failed: number; notInstitution: number }> {
  const rows = await db
    .select({ raw: institutionAliases.raw, source: institutionAliases.source, institutionId: institutionAliases.institutionId, verifyAttempts: institutionAliases.verifyAttempts })
    .from(institutionAliases);
  const failed = (await aliasesAwaitingUser(db)).length;
  let pending = 0, notInstitution = 0;
  const manualNull: string[] = [];
  // "자동 처리 대기" = 승격 선별이 실제로 집을 표기(verify/institution/select와 같은 술어 — 지금 어디에도 없는 옛 표기는 묻지 않는다, §15.6).
  const tryingRaws = rows.filter((r) => r.source === "pending" && r.verifyAttempts < INSTITUTION_VERIFY_MAX_ATTEMPTS).map((r) => r.raw);
  const occ = await aliasOccurrences(db, tryingRaws);
  for (const r of rows) {
    if (r.source === "pending") { if (r.verifyAttempts < INSTITUTION_VERIFY_MAX_ATTEMPTS && !isUnused(occ.get(r.raw))) pending += 1; }
    else if (r.source === "llm" && r.institutionId == null) notInstitution += 1;
    else if (r.source === "manual" && r.institutionId == null) manualNull.push(r.raw);
  }
  if (manualNull.length > 0) {
    // 최신 원장 행 — 별칭 표의 canRevert와 같은 열쇠(created_at desc, D16).
    const revs = await db
      .select({ raw: institutionAliasRevisions.raw, action: institutionAliasRevisions.action, actor: institutionAliasRevisions.actor })
      .from(institutionAliasRevisions)
      .where(inArray(institutionAliasRevisions.raw, manualNull))
      .orderBy(desc(institutionAliasRevisions.createdAt));
    const latest = new Map<string, (typeof revs)[number]>();
    for (const v of revs) if (!latest.has(v.raw)) latest.set(v.raw, v);
    for (const raw of manualNull) {
      const v = latest.get(raw);
      if (v?.action === "skip" && v.actor === "user") notInstitution += 1;
    }
  }
  return { pending, failed, notInstitution };
}

export type InstitutionPaperRow = {
  id: string;
  title: string | null;
  year: string | null;
  via: (typeof paperInstitutions.$inferSelect)["via"];
  /** 이 논문에서 **이 기관 소속**인 서재 저자(position 오름) — 저자 자리 말은 화면이 position-words authorSlotText로. */
  authors: { slug: string; name: string; position: number; isFirst: boolean }[];
  authorCount: number; // 그 논문의 저자 총수(순번 라벨 분모)
};

export type InstitutionAuthorRow = {
  authorId: string; slug: string; name: string;
  papers: number; // 이 기관 소속으로 쓴 서재 편수
  currentAffiliation: string | null;
  currentInstitutionSlug: string | null; // 접혔으면 링크 대상
  currentDiffers: boolean; // "→ 현재 X" 표시 여부(현재 소속이 있고 이 기관이 아닐 때만)
};

export type InstitutionMoveRow = {
  authorSlug: string; authorName: string;
  otherSlug: string | null; otherName: string; // 유입이면 이전 기관, 유출이면 다음 기관
  year: string | null; source: InstitutionMove["source"];
  /** 두 끝 — 출발 기관의 마지막 근거와 도착 기관의 첫 근거(날짜·무엇의 날짜인가·판). 옮긴 날은 모르니 화면은 "사이"로 쓴다(사용자 11-16). */
  from: { date: string | null; basis: InstitutionMove["toCell"]["basis"]; version: string | null };
  to: { date: string | null; basis: InstitutionMove["toCell"]["basis"]; version: string | null };
};

export type InstitutionAliasRow = {
  raw: string;
  /** 귀속된 기관(없으면 null) — 화면이 "미귀속 행"을 알아본다: 재시도(repromote) 버튼이 pending뿐 아니라
   *  "기관 아님"(llm·null)·되돌려 미귀속이 된(manual·null) 행에도 서야 다시 물을 진입점이 생긴다. */
  institutionId: string | null;
  source: (typeof institutionAliases.$inferSelect)["source"];
  layer: (typeof institutionAliases.$inferSelect)["layer"];
  decidedAt: Date | null;
  verifyAttempts: number;
  /** 자동 처리 상한 소진(D21 INSTITUTION_VERIFY_MAX_ATTEMPTS) — 배지 판정을 **서버가** 한다.
   *  라벨 모듈은 클라 번들이라 schema 값을 import하지 않는다(entity-kind-ui.ts 머리주석 규율). */
  attemptsExhausted: boolean;
  latestRevision: { id: string; action: string; actor: string; reason: string | null; createdAt: Date; revertedById: string | null } | null;
  canRevert: boolean;
  /** 지금 어디에도 없는 표기(occurrences.ts — 논문 소속·바이라인·papers.org·현재 소속 0). S2 프로필 시절에 들어와 남은 원장 행이 대부분이다.
   *  행은 지우지 않는다(§3.2 되돌리기 이력) — 표가 "쓰이지 않는 옛 표기" 접힘으로 내린다(§15.6). */
  unused: boolean;
};

/** 기관 계열 재료(산하를 둔 계열 맨 위일 때만 — family.ts). 헤더 "계열 전체 N편 · 직접 M편"·산하 기관 표·논문 목록 범위 전환이 읽는다. */
export type InstitutionFamilyDetail = {
  /** 계열 전체 distinct 편수(두 자식에 걸린 논문 1편) */
  paperCount: number;
  /** 산하 기관 — 직접 편수 내림 → 이름(코드유닛) */
  children: { slug: string; name: string; papers: number }[];
  /** 계열 전체 논문(연도 오름 nulls last → 제목) — 저자 칩은 구성원 어디에 소속이든, via는 그 논문 링크 중 가장 앞선 근거 */
  papers: InstitutionPaperRow[];
};

export type InstitutionDetail = {
  institutionId: string; slug: string; name: string;
  parent: { slug: string; name: string } | null;
  mergedInto: { slug: string; name: string } | null;
  links: InstitutionLink[] | null;
  profileCheckedAt: Date | null;
  verifyAttempts: number;
  profileRefreshRequestedAt: Date | null;
  profileSnapshot: InstitutionProfileSnapshot | null;
  profileSnapshotAtRefresh: InstitutionProfileSnapshot | null; // D19 diff의 base(저장값끼리 비교는 금지 — page가 라이브와 뺀다)
  description: ResolvedDescription;
  sections: EntitySectionEntry; // 페이지가 loadEntityHistory에 그대로 넘긴다(이중 로드 회피 — 저자 동형)
  /** 그 기관 자신의 링크 수(직접) — 산하를 둔 기관의 계열 전체는 family.paperCount. 이름을 붙여 보이는 자리(산하 기관 블록 "직접 M편")에만 쓴다. */
  paperCount: number; authorCount: number; latestYear: string | null;
  /** 기관의 서재 논문 수 — 한 벌(family.ts libraryMembersOf: 산하를 둔 기관은 계열 distinct, 그 밖은 직접). 첫 프로필 문턱·소개 없음 문구가 이 수다. */
  libraryPaperCount: number;
  libraryPapers: InstitutionPaperRow[];
  /** 산하를 둔 계열 맨 위면 계열 재료, 아니면 null(잎은 그대로) */
  family: InstitutionFamilyDetail | null;
  authorRows: InstitutionAuthorRow[];
  /** 유입·유출 — movement.ts flowsOf(접기 none·꼬리 포함 · 산하를 둔 기관은 계열 단위 — 같은 계열 안의 이동은 빠진다) */
  movesIn: InstitutionMoveRow[]; movesOut: InstitutionMoveRow[];
  trajectory: { year: string; area: string; count: number }[];
  areaMeta: Record<string, { name: string; hue: string; position: number }>;
  aliases: InstitutionAliasRow[];
  runnerActiveSinceRequest: boolean;
};

/** 별칭 행 + 최신 원장 행(D16: created_at desc 한 열쇠) → 화면 행. 기관별 표(institutionDetail)와 미귀속 표
 *  (orphanAliases)가 **같은 한 벌**을 쓴다 — canRevert 술어(D8: API 409와 같은 술어)가 두 벌이 되면 화면 둘이
 *  서로 다른 버튼을 그린다. 입력 정렬(raw 오름)은 호출자가 정해 그대로 보존한다. */
async function decorateAliasRows(
  db: Db,
  aliasRows: (typeof institutionAliases.$inferSelect)[],
): Promise<InstitutionAliasRow[]> {
  const revRows = aliasRows.length === 0 ? [] : await db
    .select().from(institutionAliasRevisions)
    .where(inArray(institutionAliasRevisions.raw, aliasRows.map((a) => a.raw)))
    .orderBy(desc(institutionAliasRevisions.createdAt));
  const latestByRaw = new Map<string, (typeof revRows)[number]>();
  for (const r of revRows) if (!latestByRaw.has(r.raw)) latestByRaw.set(r.raw, r);
  // 지금 등장 — occurrences.ts 한 벌(승격 선별·팔레트·프로필 프롬프트와 같은 판정). 0행이면 읽지 않는다.
  const occ = await aliasOccurrences(db, aliasRows.map((a) => a.raw));
  return aliasRows.map((a) => {
    const latest = latestByRaw.get(a.raw) ?? null;
    return {
      raw: a.raw, institutionId: a.institutionId, source: a.source, layer: a.layer, decidedAt: a.decidedAt, verifyAttempts: a.verifyAttempts,
      attemptsExhausted: a.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS,
      latestRevision: latest && { id: latest.id, action: latest.action, actor: latest.actor, reason: latest.reason, createdAt: latest.createdAt, revertedById: latest.revertedById },
      // 되돌리기는 **최신 행 하나**만(§3.3) — 이미 되돌린 행과 revert 행 자신은 제외(D8: API 409와 같은 술어).
      canRevert: latest != null && latest.revertedById == null && latest.action !== "revert",
      unused: isUnused(occ.get(a.raw)),
    };
  });
}

/** 미귀속 표기(institution_id IS NULL) 전량, raw 오름 — 승격 대기(source 'pending')와 "기관 아님" 판정(llm·manual)이
 *  섞인다. 기관별 별칭 표는 기관 문맥이라 이 행들이 **갈 곳이 없다**(§11 운영 "별칭 표에서 훑어보기"를 화면이
 *  닫으려면 /institutions 목록에 한 절이 필요하다 — 코디네이터 판정, 스펙 §8 보강). 재지정·재시도·되돌리기의
 *  버튼 판정은 기관별 표와 **같은 함수**(decorateAliasRows)가 준다. */
export async function orphanAliases(db: Db): Promise<InstitutionAliasRow[]> {
  const rows = await db
    .select().from(institutionAliases)
    .where(isNull(institutionAliases.institutionId))
    .orderBy(asc(institutionAliases.raw));
  return decorateAliasRows(db, rows);
}

/** 별칭 재지정 대상 — 흡수되지 않은 기관 전량, 이름 오름(재지정 PATCH 가드와 같은 집합 — 흡수된 기관으로는 409).
 *  기관 상세 ⑨ 표·/institutions 미귀속 표·인박스 alias 카드(src/inbox/load-alias.ts)가 같은 select 목록을 쓴다. */
export async function aliasReassignTargets(db: Db): Promise<{ institutionId: string; name: string }[]> {
  return db
    .select({ institutionId: institutions.id, name: institutions.name })
    .from(institutions)
    .where(isNull(institutions.mergedIntoId))
    .orderBy(asc(institutions.name));
}

/** 기관 상세: slug 미존재 시 null(page가 notFound). 흡수된 기관도 페이지가 있어야 "흡수처로" 안내가 설 자리가
 *  있다(저자가 ambiguous에도 페이지를 주는 것과 같은 판단 — authorDetail 도크).
 *  pre: 같은 요청에서 이미 읽은 기관 전량·별칭 맵(loadInstitutionContext) — 넘기면 이동·궤적까지 그 값을 나눠 쓰고,
 *  없으면 여기서 **한 번** 읽어 나눠 쓴다(감사 A76: 전엔 기관 전량 4회·별칭 2회를 읽었다. 결과는 같다). */
export async function institutionDetail(db: Db, slug: string, view?: AnchorsView, pre?: InstitutionPreload): Promise<InstitutionDetail | null> {
  const [inst] = await db.select().from(institutions).where(eq(institutions.slug, slug));
  if (!inst) return null;
  const insts = pre?.insts ?? (await loadInstitutionsById(db));
  const metaById = insts;
  const metaOf = (id: string | null) => (id == null ? null : metaById.get(id) ?? null);
  // 계열 한 규칙(family.ts) — 산하를 둔 계열 맨 위면 헤더·논문 목록·유입·유출이 계열 단위 재료를 함께 받는다(잎은 전과 같다).
  const family = institutionFamily(insts);
  const isParent = inst.mergedIntoId == null && family.isParent(inst.id);
  const memberIds = inst.mergedIntoId == null ? libraryMembersOf(family, inst.id) : [inst.id]; // 기관의 서재 논문 한 벌(family.ts)

  // ⑥ 서재 논문 — 연도 오름 nulls last → 제목 오름(conceptDetail.usage·authorDetail과 같은 정렬) → 논문 id(동률 결정론).
  //    산하를 둔 기관은 구성원 링크까지 한 번에 읽는다(직접 = 이 기관 링크 · 계열 전체 = 구성원 링크의 distinct 논문).
  const linkRows = await db
    .select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId, via: paperInstitutions.via, title: papers.title, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(inArray(paperInstitutions.institutionId, memberIds))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title), asc(paperInstitutions.paperId));
  const directLinks = linkRows.filter((r) => r.institutionId === inst.id);
  const paperIds = [...new Set(linkRows.map((r) => r.paperId))];
  const directIds = new Set(directLinks.map((r) => r.paperId));

  const paRows = paperIds.length === 0 ? [] : await db
    .select({
      paperId: paperAuthors.paperId, authorId: authors.id, slug: authors.slug, name: authors.name,
      position: paperAuthors.position, affiliations: paperAuthors.affiliations, currentAffiliation: authors.currentAffiliation,
    })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, paperIds))
    .orderBy(asc(paperAuthors.position));

  const aliasMap = pre?.aliasMap ?? (await loadAliasMap(db, insts));
  // 한 행(논문·저자)의 affiliations 중 하나라도 이 기관으로 접히면 소속 저자(재구축 ①과 같은 규칙 — 행당 1회).
  // 계열 전체 목록의 칩은 같은 술어의 계열판(구성원 어디로든 접히면 — foldsIntoAny).
  const members = new Set(memberIds);
  const mineByPaper = new Map<string, InstitutionPaperRow["authors"]>();
  const familyMineByPaper = new Map<string, InstitutionPaperRow["authors"]>();
  const totalByPaper = new Map<string, number>();
  const push = (m: Map<string, InstitutionPaperRow["authors"]>, r: (typeof paRows)[number]) => {
    const list = m.get(r.paperId) ?? [];
    list.push({ slug: r.slug, name: r.name, position: r.position, isFirst: r.position === 0 });
    m.set(r.paperId, list);
  };
  for (const r of paRows) {
    totalByPaper.set(r.paperId, (totalByPaper.get(r.paperId) ?? 0) + 1);
    if (directIds.has(r.paperId) && foldsInto(r.affiliations, aliasMap, inst.id)) push(mineByPaper, r);
    if (isParent && foldsIntoAny(r.affiliations, aliasMap, members)) push(familyMineByPaper, r);
  }
  const libraryPapers: InstitutionPaperRow[] = directLinks.map((r) => ({
    id: r.paperId, title: r.title, year: yearStr(r.publicationDate), via: r.via,
    authors: mineByPaper.get(r.paperId) ?? [], authorCount: totalByPaper.get(r.paperId) ?? 0,
  }));
  let familyDetail: InstitutionFamilyDetail | null = null;
  if (isParent) {
    // 계열 전체 — 한 논문이 구성원 둘에 걸려도 한 줄(첫 등장 = 같은 정렬 자리). via는 그 논문 링크 중 가장 앞선 근거(저자 소속 → 바이라인 → 논문 단위).
    const byPaper = new Map<string, InstitutionPaperRow>();
    for (const r of linkRows) {
      const cur = byPaper.get(r.paperId);
      if (cur) { if (VIA_RANK[r.via] < VIA_RANK[cur.via]) cur.via = r.via; continue; }
      byPaper.set(r.paperId, {
        id: r.paperId, title: r.title, year: yearStr(r.publicationDate), via: r.via,
        authors: familyMineByPaper.get(r.paperId) ?? [], authorCount: totalByPaper.get(r.paperId) ?? 0,
      });
    }
    const childPapers = new Map<string, number>();
    for (const r of linkRows) if (r.institutionId !== inst.id) childPapers.set(r.institutionId, (childPapers.get(r.institutionId) ?? 0) + 1);
    familyDetail = {
      paperCount: byPaper.size,
      children: family.childrenOf(inst.id)
        .map((id) => ({ slug: metaOf(id)?.slug ?? id, name: metaOf(id)?.name ?? id, papers: childPapers.get(id) ?? 0 }))
        .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name) || cmpStr(a.slug, b.slug)),
      papers: [...byPaper.values()],
    };
  }
  // 저자 표 — 집계는 기관 스냅샷과 한 벌(author-counts.ts — 감사 이월 B6-1: 두 화면 값이 같다). 재료는 이 기관 자신의 링크 논문 행.
  const authorRows: InstitutionAuthorRow[] = institutionAuthorCounts(paRows.filter((r) => directIds.has(r.paperId)), aliasMap, inst.id).map(({ row: r, papers }) => {
    const curId = r.currentAffiliation != null ? aliasMap.get(aliasKey(r.currentAffiliation)) ?? null : null;
    return {
      authorId: r.authorId, slug: r.slug, name: r.name, papers,
      currentAffiliation: r.currentAffiliation,
      currentInstitutionSlug: curId != null ? metaOf(curId)?.slug ?? null : null,
      currentDiffers: r.currentAffiliation != null && curId !== inst.id,
    };
  });

  // ⑧ 유입·유출 — 이동 한 규칙(movement.ts): 접기 none·꼬리 포함 이동을 flowsOf가 이 기관(산하를 둔 기관은 계열 — 같은 계열
  //    안의 이동은 그 계열의 유입·유출이 아니다)으로 고른다. 기관 프로필 프롬프트가 같은 행을 요약한다.
  const flows = flowsOf(await institutionMovements(db, { fold: "none", tail: true }, { insts, aliasMap }), inst.id, family);
  const toRow = (m: InstitutionMove, otherId: string | null): InstitutionMoveRow => ({
    authorSlug: m.authorSlug, authorName: m.authorName,
    otherSlug: metaOf(otherId)?.slug ?? null, otherName: metaOf(otherId)?.name ?? "(미상)",
    year: m.year, source: m.source,
    from: { date: m.fromCell.date, basis: m.fromCell.basis, version: m.fromCell.version },
    to: { date: m.toCell.date, basis: m.toCell.basis, version: m.toCell.version },
  });
  const movesIn = flows.inbound.map((m) => toRow(m, m.fromId));
  const movesOut = flows.outbound.map((m) => toRow(m, m.toId));

  // ⑤ 궤적 + 색 — 앵커 로더 1회(호출자가 넘기면 재사용 — 기관 페이지가 라이브 스냅샷과 같은 view를 쓴다). 키 = anchorId(R17),
  //   색 = 앵커 position 팔레트(AnchorStat.hue — 새 색 발명 금지). 잔여("residual")는 areaMeta에 싣지 않는다 — 막대가 muted 회색·
  //   RESIDUAL_ANCHOR.name으로 떨군다(trajectory-bars).
  const anchorView = view ?? (await loadPaperAnchors(db));
  const trajectory = await institutionTrajectory(db, inst.id, anchorView, { insts });
  const areaMeta: InstitutionDetail["areaMeta"] = {};
  for (const a of anchorView.anchors) areaMeta[a.id] = { name: a.name, hue: a.hue, position: a.position };

  // ⑨ 별칭 표 — 이 기관으로 접힌 raw(raw 오름) + 각 raw의 최신 원장 행(D16: created_at desc 한 열쇠).
  const aliases = await decorateAliasRows(
    db,
    await db.select().from(institutionAliases).where(eq(institutionAliases.institutionId, inst.id)).orderBy(asc(institutionAliases.raw)),
  );

  // 상태기 running — 저자와 같은 술어(열린 verify.institution 행 = 단위 진행 중 — 판정 R38).
  let runnerActiveSinceRequest = false;
  if (inst.profileRefreshRequestedAt != null) {
    const running = await db.select({ id: jobRuns.id }).from(jobRuns)
      .where(and(eq(jobRuns.job, "verify.institution"), isNull(jobRuns.finishedAt)))
      .limit(1);
    runnerActiveSinceRequest = running.length > 0;
  }

  const sections = (await loadEntitySections(db, "institution", [inst.id])).get(inst.id) ?? {};
  // 상위 = 계열 맨 위(family.ts — 흡수처로 풀린 상위). 흡수된 기관은 페이지가 흡수처로 넘기므로 상위를 세우지 않는다.
  const top = family.topOf(inst.id);
  const parentMeta = inst.mergedIntoId == null && top !== inst.id ? metaOf(top) : null;
  const mergedMeta = metaOf(inst.mergedIntoId);
  return {
    institutionId: inst.id, slug: inst.slug, name: inst.name,
    parent: parentMeta && { slug: parentMeta.slug, name: parentMeta.name },
    mergedInto: mergedMeta && { slug: mergedMeta.slug, name: mergedMeta.name },
    links: inst.links, profileCheckedAt: inst.profileCheckedAt, verifyAttempts: inst.verifyAttempts,
    profileRefreshRequestedAt: inst.profileRefreshRequestedAt,
    profileSnapshot: inst.profileSnapshot, profileSnapshotAtRefresh: inst.profileSnapshotAtRefresh,
    description: descriptionFromSections({ description: null }, sections), sections,
    paperCount: directLinks.length, authorCount: authorRows.length, libraryPaperCount: paperIds.length,
    latestYear: libraryPapers.reduce<string | null>((m, p) => (p.year != null && (m == null || p.year > m) ? p.year : m), null),
    libraryPapers, family: familyDetail, authorRows, movesIn, movesOut, trajectory, areaMeta, aliases, runnerActiveSinceRequest,
  };
}
