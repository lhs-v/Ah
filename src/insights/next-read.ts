/**
 * 다음 읽기 제안 (E-4 §5, 인사이트 2) — 서재 중심성 × 미읽음 × 트렌딩.
 *
 * 확정 계약 점수식: 내부피인용수*2 + log10(1+citationCount) + (trendingScore>0 ? 1 : 0).
 *   · 내부피인용수: 서재 안에서 이 논문을 인용한 논문 수(citations.citedId 카운트) — 서재 중심성.
 *   · citationCount: 세계 인용수(S2) — log10로 완만히(대형 논문 지배 방지).
 *   · trending: CWC 상승세면 +1(현재성 보너스).
 * 서버가 상위 5 후보를 낸다(무저장 — 요청 시 계산, 가드레일 §6.5 ④). 클라가 reading-store로
 * 완독(≥0.9)·진행 중을 걸러 상위 1~2편만 표시(홈 위젯).
 */

import { cmpStr } from "@/lib/cmp";
import { desc, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, citations } from "@/db/schema";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";

/** 점수 입력 1건 — 순수 함수 테스트를 위한 최소 형태. */
export type NextReadInput = {
  paperId: string;
  title: string;
  internalCitations: number;
  citationCount: number | null;
  trendingScore: number | null;
};

export type NextReadCandidate = NextReadInput & { score: number };

/** 확정 계약 점수식. citationCount·trendingScore null은 0 취급. */
export function nextReadScore(p: {
  internalCitations: number;
  citationCount: number | null;
  trendingScore: number | null;
}): number {
  const internal = p.internalCitations * 2;
  const world = Math.log10(1 + Math.max(0, p.citationCount ?? 0));
  const trending = (p.trendingScore ?? 0) > 0 ? 1 : 0;
  return internal + world + trending;
}

/** 후보 목록을 점수 내림차순으로(동점은 내부피인용 → 세계인용 → paperId 안정 정렬). */
export function rankNextRead(inputs: NextReadInput[]): NextReadCandidate[] {
  return inputs
    .map((p) => ({ ...p, score: nextReadScore(p) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.internalCitations - a.internalCitations ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        cmpStr(a.paperId, b.paperId),
    );
}

/** 홈 위젯이 쓰는 직렬화 형태(근거 표기 포함). */
export type NextReadItem = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number; // citationCount(없으면 0) — "세계 N.NK" 표기용
  score: number;
};

/** 서재 내부 피인용 수(citations.citedId 빈도 — 서재 안에서 이 논문을 인용한 논문 수). 다음 읽기 점수와 홈 스포트라이트
 *  (인용 급증·출처/순위 변동의 "서재 N편이 인용"·안 연 허브)가 같은 정의를 쓴다 — 두 벌이면 같은 논문의 "서재 내 피인용"이
 *  화면마다 갈린다. 확정된 인용(CONFIRMED_CITATION_STATUSES — 지도·계보와 같은 술어)만 센다: 사람이 거절한 것·판정 대기는 빠진다.
 *  사람·기관의 "서재 인용"(지도 `기관·저자로 찾기`)은 같은 셈을 논문 묶음에 쓴 것이다(citations/library-cited-by.ts — 자기 논문끼리는 뺀다). */
export async function internalCitationCounts(db: Db): Promise<Map<string, number>> {
  const rows = await db
    .select({ citedId: citations.citedId })
    .from(citations)
    .where(inArray(citations.status, CONFIRMED_CITATION_STATUSES));
  const internal = new Map<string, number>();
  for (const c of rows) internal.set(c.citedId, (internal.get(c.citedId) ?? 0) + 1);
  return internal;
}

/**
 * 서버 상위 N 후보(기본 5). 전 논문의 내부피인용(citations.citedId 카운트)·세계 계량을 로드해 점수화.
 * 클라 필터(완독·진행 중 제외)에서 일부가 빠지므로 넉넉히 5를 준다. 무저장(요청 시 계산).
 */
export async function loadNextReadCandidates(db: Db, limit = 5): Promise<NextReadItem[]> {
  const [paperRows, internal] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        citationCount: papers.citationCount,
        trendingScore: papers.trendingScore,
      })
      .from(papers)
      .orderBy(desc(papers.createdAt)),
    internalCitationCounts(db),
  ]);

  const inputs: NextReadInput[] = paperRows.map((p) => ({
    paperId: p.id,
    title: p.title ?? "(제목 인식 중)",
    internalCitations: internal.get(p.id) ?? 0,
    citationCount: p.citationCount,
    trendingScore: p.trendingScore,
  }));

  return rankNextRead(inputs)
    .slice(0, limit)
    .map((c) => ({
      paperId: c.paperId,
      title: c.title,
      internalCitations: c.internalCitations,
      worldCitations: c.citationCount ?? 0,
      score: c.score,
    }));
}
