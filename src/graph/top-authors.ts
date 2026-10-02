import { cmpStr } from "@/lib/cmp";
import { authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { anchorDistFields, dominantMatches } from "@/anchors/distribution";
import { ANCHOR_MAX } from "@/anchors/vocab";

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
  // 앵커 묶음: 구 byMyArea(내 Area slug 키)를 대체. 키 = anchorId | RESIDUAL_ANCHOR.key — slug가 아닌 이유는
  // 개념 앵커와 태스크 앵커가 같은 slug를 가질 수 있어서다(R17). 잔여는 앵커가 1개 이상일 때만 한 절로 싣는다
  // (앵커 0이면 모든 논문이 잔여라 그 절이 전역과 같은 목록 — 싣지 않는다).
  byAnchor: Record<string, TopAuthorRow[]>;
  // 키 → 표시명·색·순서(페이지 헤더 라벨·색점). 잔여는 position = ANCHOR_MAX(앵커 뒤 꼬리).
  anchorMeta: Record<string, { name: string; hue: string; position: number }>;
};

/** 저자 Top10(전역+앵커별) — §2.2 소비.
 * paperAuthors·authors 전량 + 앵커 로더 1회(loadPaperAnchors — 소속은 저장하지 않고 읽기 시 계산) 뒤 TS 집계.
 * 논문의 앵커 = paperAnchorOf(평균 제거 코사인 1순위, 문턱 미달·벡터 없음 = 잔여).
 * 정렬: 코퍼스 논문 수 내림차순 → 동률은 authors.citationCount(null=0) 내림차순 → 이름 오름차순(결정성).
 * opts.dominantAnchor(/authors 레일 ?anchor=): global을 **주 앵커가 그것인 저자**로 좁힌다 — 주 앵커는 목록 로더(authorList)와 같은
 * anchorDistFields(저자의 링크 논문 전부)이고 술어도 목록과 같은 dominantMatches다. 편수는 그대로 전체 편수(목록 편수 칸과 같은 뜻).
 * byAnchor(앵커 안 편수 기준 — 수확 대상 선정)는 이 옵션과 무관하다. */
export async function topAuthors(
  db: Db, limit = 10, anchorsView?: AnchorsView, opts?: { dominantAnchor?: string | null },
): Promise<TopAuthors> {
  const allPaperAuthors = await db.select().from(paperAuthors);
  const allAuthors = await db.select().from(authors);
  const authorMap = new Map(allAuthors.map((a) => [a.id, a]));
  const view = anchorsView ?? (await loadPaperAnchors(db)); // 호출자가 같은 요청에서 이미 읽었으면 재사용(/authors)
  const keyOf = (paperId: string) => paperAnchorOf(view, paperId).anchorId ?? RESIDUAL_ANCHOR.key;

  // 저자별 코퍼스 논문 수 집계 (전역)
  const globalCount = new Map<string, number>();
  for (const pa of allPaperAuthors) {
    globalCount.set(pa.authorId, (globalCount.get(pa.authorId) ?? 0) + 1);
  }

  // 앵커별 저자 논문 수 집계: 앵커 키 → authorId → count (잔여도 한 키)
  const anchorCount = new Map<string, Map<string, number>>();
  for (const pa of allPaperAuthors) {
    const key = keyOf(pa.paperId);
    if (!anchorCount.has(key)) anchorCount.set(key, new Map());
    const m = anchorCount.get(key)!;
    m.set(pa.authorId, (m.get(pa.authorId) ?? 0) + 1);
  }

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
      return cmpStr(a.name, b.name);
    });
  }

  const dominantAnchor = opts?.dominantAnchor ?? null;
  let inFilter: (authorId: string) => boolean = () => true;
  if (dominantAnchor != null) {
    const papersOf = new Map<string, string[]>();
    for (const pa of allPaperAuthors) {
      const list = papersOf.get(pa.authorId);
      if (list) list.push(pa.paperId);
      else papersOf.set(pa.authorId, [pa.paperId]);
    }
    inFilter = (authorId) => dominantMatches(anchorDistFields(papersOf.get(authorId) ?? [], [], view).dominantKey, dominantAnchor);
  }
  const globalRows = sortRows(
    [...globalCount.entries()].filter(([authorId]) => inFilter(authorId)).map(([authorId, count]) => toRow(authorId, count))
  ).slice(0, limit);

  // 앵커별 Top — 앵커 position 순(결정적) + 잔여 꼬리. 저자 있는 절만.
  const byAnchor: Record<string, TopAuthorRow[]> = {};
  const anchorMeta: TopAuthors["anchorMeta"] = {};
  if (view.anchors.length === 0) return { global: globalRows, byAnchor, anchorMeta };
  const ordered = [
    ...view.anchors.map((a) => ({ key: a.id, name: a.name, hue: a.hue, position: a.position })),
    { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, position: ANCHOR_MAX },
  ];
  for (const g of ordered) {
    const m = anchorCount.get(g.key);
    if (!m) continue;
    const rows = sortRows([...m.entries()].map(([authorId, count]) => toRow(authorId, count))).slice(0, limit);
    if (rows.length > 0) {
      byAnchor[g.key] = rows;
      anchorMeta[g.key] = { name: g.name, hue: g.hue, position: g.position };
    }
  }
  return { global: globalRows, byAnchor, anchorMeta };
}
