import { papers, paperReferences, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import { normalizeFingerprint } from "@/citations/structure";

// G-2d 기능 2 — 공통 선행/후속 집계(Connected Papers식): 그래프 밖 문헌 발굴.
// 기존 citationGaps(§5.1)와의 차이: ① 그룹 키가 식별자 아닌 **제목 지문**(detect.ts 3층 키의
// normalizeFingerprint 재사용)이라 식별자 결손·상이 행이 한 문헌으로 합산되고, ② 문턱 N≥3의
// "공통" 목록이며, ③ 근거(citedBy — 내 서재의 어느 논문들이 공통 인용하는가)를 함께 반환한다
// (블랙박스 금지 — 화면이 "내 서재 N편이 공통 인용"을 노출). 요청 시 계산·캐시 금지(가드레일 ④).

export type CommonRefInput = {
  paperId: string; // 근거가 되는 내 서재 논문 id
  title: string | null;
  s2Id: string | null;
  arxivId: string | null;
  year?: number | null;
  citationCount?: number | null;
  openAccessPdfUrl?: string | null;
};

export type CorpusKeyLite = {
  id: string;
  title: string | null;
  s2Id: string | null;
  arxivId: string | null;
};

export type CommonRefRow = {
  title: string | null;
  count: number; // 공통 인용한(당한) 내 서재 논문 수 — distinct
  citedBy: string[]; // 근거 논문 id들(정렬 — 결정적)
  s2Id: string | null;
  arxivId: string | null;
  year: number | null;
  citationCount: number | null;
  openAccessPdfUrl: string | null;
};

/** 서재 밖 문헌을 제목 지문(없으면 식별자)으로 그룹핑해 공통 수 min 이상만 상위 목록으로.
 *  순수 함수 — 선행(refs)·후속(reception) 양쪽이 같은 집계를 공유한다. */
export function aggregateCommonRefs(
  rows: CommonRefInput[],
  corpus: CorpusKeyLite[],
  opts: { min?: number; limit?: number } = {},
): CommonRefRow[] {
  const min = opts.min ?? 3;
  const limit = opts.limit ?? 20;

  // 서재 보유 판정 3중 키 — s2Id·arxivId·제목 지문 어느 쪽이든 매칭되면 "서재 밖"이 아니다.
  const corpusS2 = new Set(corpus.map((p) => p.s2Id).filter((x): x is string => x != null));
  const corpusArxiv = new Set(corpus.map((p) => p.arxivId).filter((x): x is string => x != null));
  const corpusFp = new Set(
    corpus.map((p) => (p.title ? normalizeFingerprint(p.title) : "")).filter((fp) => fp.length > 0),
  );

  type Acc = {
    title: string | null; s2Id: string | null; arxivId: string | null;
    year: number | null; citationCount: number | null; openAccessPdfUrl: string | null;
    pids: Set<string>;
  };
  const grouped = new Map<string, Acc>();

  for (const r of rows) {
    if (r.s2Id != null && corpusS2.has(r.s2Id)) continue;
    if (r.arxivId != null && corpusArxiv.has(r.arxivId)) continue;
    const fp = r.title ? normalizeFingerprint(r.title) : "";
    if (fp.length > 0 && corpusFp.has(fp)) continue;

    // 그룹 키: 제목 지문 우선(식별자 결손 행 합산), 없으면 식별자 폴백, 둘 다 없으면 집계 불가.
    const key = fp.length > 0 ? `fp:${fp}` : r.s2Id ? `s2:${r.s2Id}` : r.arxivId ? `ax:${r.arxivId}` : null;
    if (key == null) continue;

    let acc = grouped.get(key);
    if (!acc) {
      acc = { title: null, s2Id: null, arxivId: null, year: null, citationCount: null, openAccessPdfUrl: null, pids: new Set() };
      grouped.set(key, acc);
    }
    acc.pids.add(r.paperId);
    // 대표 필드는 첫 non-null(citationGaps 관례 동형).
    if (acc.title == null && r.title != null) acc.title = r.title;
    if (acc.s2Id == null && r.s2Id != null) acc.s2Id = r.s2Id;
    if (acc.arxivId == null && r.arxivId != null) acc.arxivId = r.arxivId;
    if (acc.year == null && r.year != null) acc.year = r.year;
    if (acc.citationCount == null && r.citationCount != null) acc.citationCount = r.citationCount;
    if (acc.openAccessPdfUrl == null && r.openAccessPdfUrl != null) acc.openAccessPdfUrl = r.openAccessPdfUrl;
  }

  const out: CommonRefRow[] = Array.from(grouped.values())
    .filter((a) => a.pids.size >= min)
    .map((a) => ({
      title: a.title, count: a.pids.size, citedBy: Array.from(a.pids).sort(),
      s2Id: a.s2Id, arxivId: a.arxivId, year: a.year,
      citationCount: a.citationCount, openAccessPdfUrl: a.openAccessPdfUrl,
    }));

  out.sort((a, b) => b.count - a.count || (b.citationCount ?? -1) - (a.citationCount ?? -1));
  return out.slice(0, limit);
}

async function loadCorpusKeys(db: Db): Promise<CorpusKeyLite[]> {
  return db.select({ id: papers.id, title: papers.title, s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
}

/** 공통 선행: 내 서재의 paperReferences에서 서재 밖 문헌을 집계 — "내 서재 N편이 공통 인용". */
export async function commonPriorWorks(db: Db, opts: { min?: number; limit?: number } = {}): Promise<CommonRefRow[]> {
  const corpus = await loadCorpusKeys(db);
  const refs = await db
    .select({
      paperId: paperReferences.paperId,
      title: paperReferences.citedTitle,
      s2Id: paperReferences.citedS2Id,
      arxivId: paperReferences.citedArxivId,
      year: paperReferences.citedYear,
      citationCount: paperReferences.citedCitationCount,
      openAccessPdfUrl: paperReferences.citedOpenAccessPdfUrl,
    })
    .from(paperReferences);
  return aggregateCommonRefs(refs, corpus, opts);
}

/** 공통 후속: paperReception(서재 밖 인용자 샘플)의 동형 집계 — "내 서재 N편을 공통 인용".
 *  reception은 논문당 상위 샘플이라 밀도가 선행보다 낮다 — 화면은 결과가 있을 때만 섹션을 그린다. */
export async function commonFollowUps(db: Db, opts: { min?: number; limit?: number } = {}): Promise<CommonRefRow[]> {
  const corpus = await loadCorpusKeys(db);
  const recs = await db
    .select({
      paperId: paperReception.paperId,
      title: paperReception.citingTitle,
      s2Id: paperReception.citingS2Id,
      arxivId: paperReception.citingArxivId,
    })
    .from(paperReception);
  return aggregateCommonRefs(recs, corpus, opts);
}
