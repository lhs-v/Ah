import { papers, authors, paperAuthors, paperTasks, taskAreaMap, myAreas } from "@/db/schema";
import type { Db } from "@/db/client";

export type TopAuthorRow = {
  authorId: string;
  slug: string; // 저자 사이클 T7 — 이름 링크 목적지 ENTITY_PAGE_HREF.author(slug)
  name: string;
  s2AuthorId: string | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"]; // 정체성 배지(null = 미검증)
  papers: number;
  hIndex: number | null;
  citationCount: number | null;
};

export type TopAuthors = {
  global: TopAuthorRow[];
  // E-3 §1.10: 구 byLane(fields 레인) → byMyArea(내 Area slug 키). 라벨은 myAreas.name으로 페이지가 해석.
  byMyArea: Record<string, TopAuthorRow[]>;
  // 내 Area slug → 표시명·색·순서(페이지 헤더 라벨·색점 소비). 활성 Area만.
  areaMeta: Record<string, { name: string; hue: string; position: number }>;
};

/** 저자 Top10(전역+내 Area별) — §2.2 소비.
 * paperAuthors·authors·papers·paperTasks·taskAreaMap·myAreas 전량 로드 후 TS 집계.
 * 논문의 내 Area = primary task → taskAreaMap → myArea. 미매핑·무태스크는 집계 제외(misc는 별도 축 없음).
 * 정렬: 코퍼스 논문 수 내림차순 → 동률은 authors.citationCount(null=0) 내림차순 → 이름 오름차순(결정성). */
export async function topAuthors(db: Db, limit = 10): Promise<TopAuthors> {
  // 전량 로드
  const allPaperAuthors = await db.select().from(paperAuthors);
  const allAuthors = await db.select().from(authors);
  const allPapers = await db.select().from(papers);
  const allPaperTasks = await db.select().from(paperTasks);
  const allTaskArea = await db.select().from(taskAreaMap);
  const allMyAreas = await db.select().from(myAreas);

  // 인덱스 구성
  const authorMap = new Map(allAuthors.map((a) => [a.id, a]));

  // 내 Area 인덱스: taskId → myAreaId, myAreaId → myArea 행
  const myAreaById = new Map(allMyAreas.map((a) => [a.id, a]));
  const myAreaIdByTask = new Map(allTaskArea.map((t) => [t.taskId, t.myAreaId]));
  // 논문 → 내 Area slug (primary task 기준). 미매핑·무태스크는 맵에 없음.
  const areaSlugByPaper = new Map<string, string>();
  for (const pt of allPaperTasks) {
    if (!pt.isPrimary) continue;
    const areaId = myAreaIdByTask.get(pt.taskId);
    if (!areaId) continue;
    const area = myAreaById.get(areaId);
    if (area) areaSlugByPaper.set(pt.paperId, area.slug);
  }

  // 저자별 코퍼스 논문 수 집계 (전역)
  const globalCount = new Map<string, number>();
  for (const pa of allPaperAuthors) {
    globalCount.set(pa.authorId, (globalCount.get(pa.authorId) ?? 0) + 1);
  }

  // 내 Area별 저자 논문 수 집계: areaSlug → authorId → count
  const areaCount = new Map<string, Map<string, number>>();
  for (const pa of allPaperAuthors) {
    const slug = areaSlugByPaper.get(pa.paperId);
    if (!slug) continue; // 미매핑·무태스크 논문은 Area별 집계 제외
    if (!areaCount.has(slug)) areaCount.set(slug, new Map());
    const m = areaCount.get(slug)!;
    m.set(pa.authorId, (m.get(pa.authorId) ?? 0) + 1);
  }

  // 저자 ID → Row 변환
  function toRow(authorId: string, paperCount: number): TopAuthorRow {
    const a = authorMap.get(authorId);
    return {
      authorId,
      slug: a?.slug ?? "",
      name: a?.name ?? "",
      s2AuthorId: a?.s2AuthorId ?? null,
      identityVerdict: a?.identityVerdict ?? null,
      papers: paperCount,
      hIndex: a?.hIndex ?? null,
      citationCount: a?.citationCount ?? null,
    };
  }

  // 정렬 함수: 논문 수 내림차순 → citationCount 내림차순 → 이름 오름차순
  function sortRows(rows: TopAuthorRow[]): TopAuthorRow[] {
    return rows.sort((a, b) => {
      if (b.papers !== a.papers) return b.papers - a.papers;
      const aCC = a.citationCount ?? 0;
      const bCC = b.citationCount ?? 0;
      if (bCC !== aCC) return bCC - aCC;
      return a.name.localeCompare(b.name);
    });
  }

  // 전역 Top
  const globalRows = sortRows(
    [...globalCount.entries()].map(([authorId, count]) => toRow(authorId, count))
  ).slice(0, limit);

  // 내 Area별 Top — myAreas.position 순으로(결정적). 저자 있는 Area만.
  const byMyArea: Record<string, TopAuthorRow[]> = {};
  const areaMeta: Record<string, { name: string; hue: string; position: number }> = {};
  const orderedAreas = [...allMyAreas].sort((a, b) => a.position - b.position);
  for (const area of orderedAreas) {
    const m = areaCount.get(area.slug);
    if (!m) continue;
    const rows = sortRows(
      [...m.entries()].map(([authorId, count]) => toRow(authorId, count))
    ).slice(0, limit);
    if (rows.length > 0) {
      byMyArea[area.slug] = rows;
      areaMeta[area.slug] = { name: area.name, hue: area.hue, position: area.position };
    }
  }

  return { global: globalRows, byMyArea, areaMeta };
}
