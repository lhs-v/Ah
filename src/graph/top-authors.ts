import { papers, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { laneOfFields, OTHER_LANE, LANES } from "./lanes";

export type TopAuthorRow = {
  authorId: string;
  name: string;
  s2AuthorId: string | null;
  papers: number;
  hIndex: number | null;
  citationCount: number | null;
};

export type TopAuthors = {
  global: TopAuthorRow[];
  byLane: Record<string, TopAuthorRow[]>;
};

/** 저자 Top10(전역+레인별) — §2.2 소비.
 * 3쿼리(paperAuthors·authors·papers) 전량 로드 후 TS 집계.
 * 정렬: 코퍼스 논문 수 내림차순 → 동률은 authors.citationCount(null=0) 내림차순 → 이름 오름차순(결정성). */
export async function topAuthors(db: Db, limit = 10): Promise<TopAuthors> {
  // 전량 로드 3쿼리
  const allPaperAuthors = await db.select().from(paperAuthors);
  const allAuthors = await db.select().from(authors);
  const allPapers = await db.select().from(papers);

  // 인덱스 구성
  const authorMap = new Map(allAuthors.map((a) => [a.id, a]));
  const paperMap = new Map(allPapers.map((p) => [p.id, p]));

  // 저자별 코퍼스 논문 수 집계 (전역)
  const globalCount = new Map<string, number>();
  for (const pa of allPaperAuthors) {
    globalCount.set(pa.authorId, (globalCount.get(pa.authorId) ?? 0) + 1);
  }

  // 레인별 저자 논문 수 집계
  // lane → authorId → count
  const laneCount = new Map<string, Map<string, number>>();
  for (const pa of allPaperAuthors) {
    const paper = paperMap.get(pa.paperId);
    if (!paper) continue;
    const lane = laneOfFields(paper.fields) ?? OTHER_LANE;
    if (!laneCount.has(lane)) laneCount.set(lane, new Map());
    const m = laneCount.get(lane)!;
    m.set(pa.authorId, (m.get(pa.authorId) ?? 0) + 1);
  }

  // 저자 ID → Row 변환
  function toRow(authorId: string, paperCount: number): TopAuthorRow {
    const a = authorMap.get(authorId);
    return {
      authorId,
      name: a?.name ?? "",
      s2AuthorId: a?.s2AuthorId ?? null,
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

  // 레인별 Top
  const byLane: Record<string, TopAuthorRow[]> = {};
  for (const lane of LANES) {
    const m = laneCount.get(lane);
    if (!m) continue;
    const rows = sortRows(
      [...m.entries()].map(([authorId, count]) => toRow(authorId, count))
    ).slice(0, limit);
    if (rows.length > 0) byLane[lane] = rows;
  }

  return { global: globalRows, byLane };
}
