/**
 * 인용 수 관측 한 점(혜성 2묶음 A — 인용 속도의 재료, 표 paper_citation_history 0072). papers.citation_count를 쓰는 모든 지점이
 * 갱신 **직후** 이것을 부른다: 인입 metadata(src/ingest/steps.ts) · S2 재수확(harvest.ts harvestOne) · 폴백 S2 채움(harvest.ts
 * fillS2ForFallbackPapers). 한 곳에 두는 이유 — 날 경계·덮어쓰기 규칙이 지점마다 달라지면 속도가 어긋난다.
 *
 * observed_at = 관측 날의 UTC 자정. 같은 날 두 번이면 뒤 값으로 덮어쓴다(onConflictDoUpdate) — 하루 안 재수확 연타가 점을 늘리지 않고,
 * 속도 계산(src/graph/citation-velocity.ts)은 날 단위면 충분하다(문턱 6일). 인용 수가 없으면(null — S2 미색인) 점을 남기지 않는다.
 * 0072 백필도 같은 날 경계(date_trunc('day', …))를 쓴다.
 */
import { paperCitationHistory } from "@/db/schema";
import type { Db } from "@/db/client";

/** 관측 시각 → 그날 UTC 자정(이력 점의 키). */
export function citationHistoryDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

export async function recordCitationCount(db: Db, paperId: string, citationCount: number | null, at: Date = new Date()): Promise<void> {
  if (citationCount == null) return;
  await db
    .insert(paperCitationHistory)
    .values({ paperId, observedAt: citationHistoryDay(at), citationCount })
    .onConflictDoUpdate({
      target: [paperCitationHistory.paperId, paperCitationHistory.observedAt],
      set: { citationCount },
    });
}
