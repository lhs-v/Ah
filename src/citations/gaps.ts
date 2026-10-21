import { papers, paperReferences } from "@/db/schema";
import type { Db } from "@/db/client";

export type GapRow = {
  citedS2Id: string | null;
  citedArxivId: string | null;
  citedTitle: string | null;
  citedYear: number | null;
  citedCitationCount: number | null;
  citedOpenAccessPdfUrl: string | null;
  citers: number;
  citerIds: string[]; // 인용한 내 서재 논문 id(정렬 — 결정적). 빈틈 표 "N편"을 펼쳐 근거 논문으로 가는 링크(audit A107)
};

/** 바깥 논문 한 편의 식별 줄기 — 아래 묶음 키(cited_s2_id ?? cited_arxiv_id)와 같은 우선순위. arXiv 쪽은 접두를 붙여 두
 *  공간이 겹치지 않게 한다. 빈틈 표의 행 앵커가 이 한 벌을 쓴다(옛 스포트라이트 수집 후보 카드의 키 `gap:${stem}`도 이 값이었다 —
 *  그 종류는 2026-10-21 추천 2묶음 C에서 은퇴). 둘 다 없는 행은 citationGaps가 이미 뺀다. */
export function gapStem(g: Pick<GapRow, "citedS2Id" | "citedArxivId">): string {
  return g.citedS2Id ?? `arxiv:${g.citedArxivId}`;
}

/** 빈틈 표 행의 id(2026-10-21부터 /recommend "원천별 보기 — 빈틈" 절 — 옛 /gaps 본표와 같은 규칙). 옛 링크 `/gaps#gap-…`는
 *  redirect가 그 절(#src-gap)로 보낸다. */
export const gapAnchorId = (g: Pick<GapRow, "citedS2Id" | "citedArxivId">): string => `gap-${gapStem(g)}`;

/**
 * 코퍼스 밖 미보유 참고문헌을 cited_s2_id(없으면 cited_arxiv_id)로 집계해
 * citers(=distinct paperId 수) 내림차순 → 동률은 citedCitationCount 내림차순 → limit.
 * 코퍼스에 이미 보유된 논문(s2Id 또는 arxivId 일치)은 제외한다. (§5.1)
 */
export async function citationGaps(db: Db, limit = 10): Promise<GapRow[]> {
  // 코퍼스 맵 구축
  const corpus = await db
    .select({ s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(papers);
  const corpusS2 = new Set(corpus.map((p) => p.s2Id).filter((x): x is string => x != null));
  const corpusArxiv = new Set(corpus.map((p) => p.arxivId).filter((x): x is string => x != null));

  // 전체 paper_references 로드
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
    .from(paperReferences);

  // 코퍼스 보유 행 제외 → 키별 집계
  // 키: citedS2Id 우선, 없으면 citedArxivId, 둘 다 없으면 건너뜀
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
    // 코퍼스 보유 여부 — s2Id 또는 arxivId 어느 쪽이든 매칭되면 제외
    const s2InCorpus = r.citedS2Id != null && corpusS2.has(r.citedS2Id);
    const arxivInCorpus = r.citedArxivId != null && corpusArxiv.has(r.citedArxivId);
    if (s2InCorpus || arxivInCorpus) continue;

    const key = r.citedS2Id ?? r.citedArxivId ?? null;
    if (key == null) continue; // 식별자 없음 — 집계 불가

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
    const entry = grouped.get(key)!;
    entry.pids.add(r.paperId);
    // 대표 필드: 첫 non-null 우선(이미 채워진 경우 덮어쓰지 않음)
    if (entry.citedTitle == null && r.citedTitle != null) entry.citedTitle = r.citedTitle;
    if (entry.citedYear == null && r.citedYear != null) entry.citedYear = r.citedYear;
    if (entry.citedCitationCount == null && r.citedCitationCount != null)
      entry.citedCitationCount = r.citedCitationCount;
    if (entry.citedOpenAccessPdfUrl == null && r.citedOpenAccessPdfUrl != null)
      entry.citedOpenAccessPdfUrl = r.citedOpenAccessPdfUrl;
  }

  const rows: GapRow[] = Array.from(grouped.values()).map((e) => ({
    citedS2Id: e.citedS2Id,
    citedArxivId: e.citedArxivId,
    citedTitle: e.citedTitle,
    citedYear: e.citedYear,
    citedCitationCount: e.citedCitationCount,
    citedOpenAccessPdfUrl: e.citedOpenAccessPdfUrl,
    citers: e.pids.size,
    citerIds: [...e.pids].sort(),
  }));

  rows.sort(
    (a, b) =>
      b.citers - a.citers ||
      (b.citedCitationCount ?? -1) - (a.citedCitationCount ?? -1),
  );

  return rows.slice(0, limit);
}
