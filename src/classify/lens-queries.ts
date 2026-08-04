/**
 * E-3 §4 — 렌즈 쿼리(분야·개념). 서버 컴포넌트가 소비.
 *
 * 분야 렌즈(/tasks):
 *   - taskTree: 내 Area(position順) → 그 Area의 태스크(내 논문 1편+만) · 편수 · 대표작.
 *   - taskDetail: 태스크 메타 · 내 논문 목록 · 대표 자원 · 수집 후보.
 * 개념 렌즈(/concepts): Task 9에서 추가(conceptList·conceptDetail).
 *
 * 정렬은 전부 결정론(nulls 명시). 색은 내 Area(myAreas.hue) — 새 색 발명 금지.
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  papers,
  paperTasks,
  tasks,
  taskAreaMap,
  myAreas,
  paperRepos,
  paperArtifacts,
  paperReferences,
  methods,
  paperMethods,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { entityDescription, loadEntitySections, type ResolvedDescription } from "@/classify/entity-description";

const MISC_HUE = "#6b7280"; // 미매핑 폴백(library MISC_AREA와 동일)

// ── taskTree ─────────────────────────────────────────────────────────────

export type TaskTreeItem = {
  taskId: string;
  slug: string;
  name: string;
  count: number; // 내 논문 편수(distinct)
  topTitle: string | null; // 대표작(피인용 최대 1편 제목)
};

export type TaskTreeArea = {
  slug: string;
  name: string;
  hue: string;
  count: number; // 이 Area의 내 논문 편수 합(태스크 편수 합 — 논문 중복 시 과대 가능하나 트리 표시용)
  tasks: TaskTreeItem[];
};

/**
 * 내 Area(position順) → 내 논문 있는 태스크 가지만.
 * - 태스크는 편수 내림 → 이름 오름(결정론).
 * - Area는 그 안에 태스크가 하나라도 있는 것만(빈 Area 생략).
 * - 대표작 = 그 태스크 내 논문 중 citationCount 최대 1편(동률은 제목 오름).
 */
export async function taskTree(db: Db): Promise<TaskTreeArea[]> {
  // 1) 내 논문이 걸린 (taskId, paperId, citationCount, title) 전량 — primary 무관(태스크 소속 = paperTasks).
  const rows = await db
    .select({
      taskId: paperTasks.taskId,
      slug: tasks.slug,
      name: tasks.name,
      paperId: papers.id,
      citationCount: papers.citationCount,
      title: papers.title,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .innerJoin(papers, eq(papers.id, paperTasks.paperId));

  // 2) taskId → myArea 매핑
  const mapRows = await db
    .select({ taskId: taskAreaMap.taskId, slug: myAreas.slug, name: myAreas.name, hue: myAreas.hue, position: myAreas.position })
    .from(taskAreaMap)
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId));
  const areaOfTask = new Map(mapRows.map((r) => [r.taskId, r]));

  // 3) 태스크별 집계
  type Agg = { taskId: string; slug: string; name: string; papers: Set<string>; top: { cc: number; title: string | null } | null };
  const taskAgg = new Map<string, Agg>();
  for (const r of rows) {
    let a = taskAgg.get(r.taskId);
    if (!a) {
      a = { taskId: r.taskId, slug: r.slug, name: r.name, papers: new Set(), top: null };
      taskAgg.set(r.taskId, a);
    }
    a.papers.add(r.paperId);
    const cc = r.citationCount ?? -1;
    // 대표작 = 피인용 최대(동률은 제목 오름 — 결정론)
    if (a.top == null || cc > a.top.cc || (cc === a.top.cc && (r.title ?? "") < (a.top.title ?? ""))) {
      a.top = { cc, title: r.title };
    }
  }

  // 4) Area로 그룹(내 논문 있는 태스크만 자연 포함 — taskAgg 자체가 내 논문 기준)
  const areaMap = new Map<string, { slug: string; name: string; hue: string; position: number; tasks: TaskTreeItem[] }>();
  for (const agg of taskAgg.values()) {
    const area = areaOfTask.get(agg.taskId);
    // 매핑 없는 태스크(인박스 대기 = misc)는 트리에서 생략 — /tasks는 매핑된 가지만.
    if (!area) continue;
    let g = areaMap.get(area.slug);
    if (!g) {
      g = { slug: area.slug, name: area.name, hue: area.hue ?? MISC_HUE, position: area.position, tasks: [] };
      areaMap.set(area.slug, g);
    }
    g.tasks.push({ taskId: agg.taskId, slug: agg.slug, name: agg.name, count: agg.papers.size, topTitle: agg.top?.title ?? null });
  }

  // 5) 정렬: Area는 position順, 태스크는 편수 내림 → 이름 오름
  const out: TaskTreeArea[] = [...areaMap.values()]
    .sort((a, b) => a.position - b.position)
    .map((g) => ({
      slug: g.slug,
      name: g.name,
      hue: g.hue,
      count: g.tasks.reduce((s, t) => s + t.count, 0),
      tasks: g.tasks.sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    }));
  return out;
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
  // 설명 두 층의 결과(우리 층 우선·CWC 폴백) + 출처. 소비처는 컬럼을 직접 읽지 않는다.
  description: ResolvedDescription;
  area: { slug: string; name: string; hue: string } | null;
  papers: TaskPaperRow[];
  topRepo: TaskResourceRepo | null; // 대표 저장소(내 논문들의 공식 저장소 최고 스타 1)
  artifactCount: number; // 내 논문들의 아티팩트 수 합
  candidates: TaskCollectCandidate[]; // 수집 후보(코퍼스 밖 공통 인용 상위 3)
};

/**
 * 태스크 상세: 메타·내 논문 목록(연도 내림·피인용 보조)·대표 자원·수집 후보.
 * slug 미존재 시 null(page가 notFound 처리).
 */
export async function taskDetail(db: Db, slug: string): Promise<TaskDetail | null> {
  const [task] = await db.select().from(tasks).where(eq(tasks.slug, slug));
  if (!task) return null;

  // 내 Area(있으면)
  const areaRows = await db
    .select({ slug: myAreas.slug, name: myAreas.name, hue: myAreas.hue })
    .from(taskAreaMap)
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(eq(taskAreaMap.taskId, task.id));
  const area = areaRows[0] ? { slug: areaRows[0].slug, name: areaRows[0].name, hue: areaRows[0].hue ?? MISC_HUE } : null;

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
    year: p.publicationDate?.slice(0, 4) ?? null,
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

  // 우리 층은 컬럼이 아니라 절(entity_sections.definition)에서 온다. 상세는 엔티티 하나라 조회도
  // 한 번 — 로더가 배열을 받는 건 목록 소비처가 N+1이 되지 않게 하기 위함이다.
  const sections = await loadEntitySections(db, "task", [task.id]);

  return {
    taskId: task.id,
    slug: task.slug,
    name: task.name,
    description: entityDescription({
      description: task.description,
      curated: sections.get(task.id)?.definition?.text ?? null,
    }),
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
    .sort((a, b) => b.citers - a.citers || (b.citedYear ?? -1) - (a.citedYear ?? -1) || (a.citedTitle ?? "").localeCompare(b.citedTitle ?? ""))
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
 * 자동 실체화 규칙: 내 서재에서 2편 이상 논문이 쓴 메서드만.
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
    .groupBy(methods.id, methods.slug, methods.name, methods.introducedYear, methods.imageUrl)
    .having(sql`count(distinct ${paperMethods.paperId}) >= 2`);

  return rows
    .map((r) => ({
      methodId: r.methodId,
      slug: r.slug,
      name: r.name,
      count: Number(r.n),
      introducedYear: r.introducedYear,
      imageUrl: r.imageUrl,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export type ConceptUsageRow = { id: string; title: string | null; year: string | null };

export type ConceptDetail = {
  methodId: string;
  slug: string;
  name: string;
  fullName: string | null;
  // 정의 두 층의 결과(우리 층 우선·CWC 폴백) + 출처. 소비처는 컬럼을 직접 읽지 않는다.
  description: ResolvedDescription;
  introducedYear: number | null;
  imageUrl: string | null;
  sourcePaperArxivId: string | null;
  sourcePaperId: string | null; // 코퍼스 매칭 시 허브 링크용(밖이면 null → arXiv 링크+수집)
  usage: ConceptUsageRow[]; // 내 서재 사용 논문 타임라인(연도순)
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
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate })
    .from(paperMethods)
    .innerJoin(papers, eq(papers.id, paperMethods.paperId))
    .where(eq(paperMethods.methodId, method.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const usage: ConceptUsageRow[] = usageRows.map((p) => ({
    id: p.id,
    title: p.title,
    year: p.publicationDate?.slice(0, 4) ?? null,
  }));

  // 우리 층은 컬럼이 아니라 절(entity_sections.definition)에서 온다 — taskDetail과 같은 계약.
  const sections = await loadEntitySections(db, "method", [method.id]);

  return {
    methodId: method.id,
    slug: method.slug,
    name: method.name,
    fullName: method.fullName,
    description: entityDescription({
      description: method.description,
      curated: sections.get(method.id)?.definition?.text ?? null,
    }),
    introducedYear: method.introducedYear,
    imageUrl: method.imageUrl,
    sourcePaperArxivId: method.sourcePaperArxivId,
    sourcePaperId,
    usage,
  };
}
