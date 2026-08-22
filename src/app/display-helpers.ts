/**
 * 화면 공용 표시 헬퍼 — 순수 함수만(DB·fetch 무의존). terms.ts·format-time.ts와 같은 층.
 *
 * S-Task C3(경계 위반 수리): 소비자가 전부 화면(§2 실측 — 화면→ingest 표시 헬퍼 import가
 * 계층 위반 2건 중 하나)이라 ingest에서 **이동**해 왔다(재수출·복제 아님 — 원본 제거):
 *   · venueLabel        ← src/ingest/venues.ts (소비: library·home·papers/[id] — ingest 자체 사용 0)
 *   · parseLeaderboard  ← src/ingest/cwc.ts    (소비: papers/[id] 허브 벤치 블록 — ingest 자체 사용 0)
 * 반대로 BenchEval 타입·toBenchEval은 수확(harvest-cwc·cwcEvalsByPaper)이 자체 사용하므로
 * ingest에 남는다 — papers.benchEvals 컬럼 형상(C의 수출 경계)이고 화면은 type-only import.
 */

/** 표시 라벨(§9) — 정본 우선("NeurIPS 2025 · oral"), 정본 없으면 원문 venue 문자열 폴백(시드 강등).
 * 연도는 venueYear(게재 인스턴스 — conferences 채널만 확정)가 있을 때만 표기.
 * arXiv 연도 폴백은 07-18 리뷰로 제거 — ICLR 논문이 전년 가을 arXiv에 올라 "ICLR 2024"(실존하는
 * 다른 회차)로 오표기되던 경로. 틀릴 수 있는 연도보다 무연도가 안전(출판월은 메타 줄이 이미 표기). */
export function venueLabel(v: {
  shortName?: string | null;
  venueYear?: number | null;
  venueNote?: string | null;
  fallbackVenue?: string | null;
}): string | null {
  if (v.shortName) {
    let s = v.shortName + (v.venueYear ? ` ${v.venueYear}` : "");
    if (v.venueNote) s += ` · ${v.venueNote}`;
    return s;
  }
  return v.fallbackVenue ?? null;
}

// (cwc.ts num과 동형의 사소한 강제 변환 — 표시 파싱 전용 로컬.)
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** leaderboard_ranks 원문 jsonb → 표시용 행(07-17). 실측 구조: {best_rank, best_metric, dataset_name}.
 * rank 없는 항목은 생략, rank 오름차순 정렬. 허브 벤치 블록이 "어떤 데이터셋에서 몇 위"를 전량 표시. */
export type LeaderboardRow = { dataset: string | null; rank: number; metric: string | null };
export function parseLeaderboard(raw: unknown): LeaderboardRow[] {
  if (!Array.isArray(raw)) return [];
  const out: LeaderboardRow[] = [];
  for (const r of raw as unknown[]) {
    const o = r as Record<string, unknown> | null;
    const rank = num(o?.best_rank);
    if (rank == null) continue;
    out.push({ dataset: typeof o?.dataset_name === "string" ? o.dataset_name : null, rank, metric: typeof o?.best_metric === "string" ? o.best_metric : null });
  }
  out.sort((a, b) => a.rank - b.rank || (a.dataset ?? "").localeCompare(b.dataset ?? ""));
  return out;
}
