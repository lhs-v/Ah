/**
 * 인용 수 관측 한 점(혜성 2묶음 A — 인용 속도의 재료, 표 paper_citation_history 0072). papers.citation_count를 쓰는 모든 지점이
 * 갱신 **직후** 이것을 부른다: 인입 metadata(src/ingest/steps.ts) · S2 재수확(harvest.ts harvestOne) · 폴백 S2 채움(harvest.ts
 * fillS2ForFallbackPapers). 한 곳에 두는 이유 — 날 경계·덮어쓰기 규칙이 지점마다 달라지면 속도가 어긋난다.
 * 넷째 지점은 인용 수 스냅숏 잡(citations.snapshot — 아래 snapshotCitationCounts, 2026-10-23 혜성 3묶음)이다 — 이 잡은 점만 찍고
 * papers.citation_count는 쓰지 않는다(그 이유는 함수 주석).
 *
 * observed_at = 관측 날의 UTC 자정. 같은 날 두 번이면 뒤 값으로 덮어쓴다(onConflictDoUpdate) — 하루 안 재수확 연타가 점을 늘리지 않고,
 * 속도 계산(src/graph/citation-velocity.ts)은 날 단위면 충분하다(문턱 6일). 인용 수가 없으면(null — S2 미색인) 점을 남기지 않는다.
 * 0072 백필도 같은 날 경계(date_trunc('day', …))를 쓴다.
 */
import { and, asc, desc, eq, isNotNull, ne } from "drizzle-orm";
import { paperCitationHistory, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { S2_BATCH_MAX, type S2BatchFacts } from "@/ingest/semantic-scholar";

/** 관측 시각 → 그날 UTC 자정(이력 점의 키). */
export function citationHistoryDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/**
 * 이 인용 수를 마지막으로 본 관측 날(같은 수의 이력 점 중 가장 늦은 것) — 없으면 null. 재수확 소식의 "이전 값을 읽은 시각" 대용이다
 * (harvest.ts fromAt — s2_fetched_at이 비었을 때: 첫 수확이거나 소속 읽기 잡의 재수확 요청 — 기관 스펙 §15.3). 인용 수 스냅숏 잡은
 * papers.citation_count를 두고 점만 찍으므로(아래) "마지막 점"이 아니라 "그 수였던 마지막 점"을 고른다.
 */
export async function lastObservedWithCount(db: Db, paperId: string, citationCount: number): Promise<Date | null> {
  const [r] = await db
    .select({ at: paperCitationHistory.observedAt })
    .from(paperCitationHistory)
    .where(and(eq(paperCitationHistory.paperId, paperId), eq(paperCitationHistory.citationCount, citationCount)))
    .orderBy(desc(paperCitationHistory.observedAt))
    .limit(1);
  return r?.at ?? null;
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

/** 인용 수 스냅숏 한 회차의 결과 — counters 재료(runners/harvest.ts citations.snapshot). failed = 실패한 묶음 요청의 사유(요청 단위). */
export type CitationSnapshotReport = {
  /** 대상 논문 수(지도에 걸린 — shelved 아님 — ∧ S2 id 있음). */
  targets: number;
  /** 보낸 묶음 요청 수 = ⌈대상 ÷ S2_BATCH_MAX⌉(실패한 요청 포함). */
  requests: number;
  /** 찍은 이력 점 수. */
  points: number;
  /** 영향력 인용 수가 바뀌어 papers에 쓴 논문 수. */
  influential: number;
  /** 응답에 없거나 인용 수가 빈 논문 수(실패한 묶음의 논문은 세지 않는다). */
  missing: number;
  failed: string[];
};

/**
 * 서재 논문의 인용 수를 가볍게 다시 재어 paper_citation_history에 점을 찍는다(혜성 = 인용 속도의 재료). 부하가 큰 S2 재수확(편당 3~4
 * 요청)과 달리 `POST /paper/batch`(500편/요청)라 회차당 요청은 ⌈대상 ÷ 500⌉. 대상 = map_status ≠ shelved ∧ s2_id 있음, s2_id 순(묶음 구성이 회차마다 같다).
 * 묶음 하나가 던지면(재시도 소진 — 429·5xx·네트워크, 그 밖) 그 묶음만 failed에 남기고 다음 묶음으로 간다.
 *
 * **papers.citation_count는 쓰지 않는다**: 그 칸은 S2 재수확(harvest.ts harvestOne)의 변경 감지 표지다 — 인용 급증·기록 갱신 소식
 * (지난 값 → 새 값)과 인용 맥락 재요청(값이 같으면 건너뜀)이 그 칸을 "지난번 수확 때 값"으로 읽는다. 스냅숏이 사흘마다 그 칸을 옮기면
 * 재수확은 사흘치 차이만 보게 되어 급증 소식이 사라지고 이정표를 넘은 순간을 놓치며 새 인용의 맥락을 다시 받지 않는다. 속도는 이력
 * 표만 읽으므로(query2 citationVelocity) 점만으로 목적을 다 한다 — 별 크기(citation_count)는 재수확 주기(목표 10일)를 따른다.
 * 영향력 인용 수는 표지가 아니라(지도 빛살·카드 표시만) 응답에 있고 값이 바뀌었을 때 papers에 쓴다.
 */
export async function snapshotCitationCounts(
  db: Db,
  batch: (ids: readonly string[]) => Promise<Map<string, S2BatchFacts>>,
  at: Date = new Date(),
): Promise<CitationSnapshotReport> {
  const rows = await db
    .select({ id: papers.id, s2Id: papers.s2Id, influential: papers.influentialCitationCount })
    .from(papers)
    .where(and(ne(papers.mapStatus, "shelved"), isNotNull(papers.s2Id)))
    .orderBy(asc(papers.s2Id));
  const report: CitationSnapshotReport = { targets: rows.length, requests: 0, points: 0, influential: 0, missing: 0, failed: [] };
  for (let i = 0; i < rows.length; i += S2_BATCH_MAX) {
    const chunk = rows.slice(i, i + S2_BATCH_MAX);
    report.requests++;
    let facts: Map<string, S2BatchFacts>;
    try {
      facts = await batch(chunk.map((r) => r.s2Id!));
    } catch (e) {
      report.failed.push(String(e).slice(0, 200));
      continue;
    }
    for (const r of chunk) {
      const f = facts.get(r.s2Id!);
      if (f?.influentialCitationCount != null && f.influentialCitationCount !== r.influential) {
        await db.update(papers).set({ influentialCitationCount: f.influentialCitationCount }).where(eq(papers.id, r.id));
        report.influential++;
      }
      if (f?.citationCount == null) { report.missing++; continue; }
      await recordCitationCount(db, r.id, f.citationCount, at);
      report.points++;
    }
  }
  return report;
}
