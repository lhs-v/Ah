/**
 * 여정 큐 로더(스펙 §6.1) — "아직 안 끝난 논문 목록"의 단일 원천.
 *
 * 비용 설계: papers 투영 1방(+노트 left join). 논문마다 카드를 읽지 않는다(카드 데이터는 화면이 필요한 만큼만 —
 * Home·논문 페이지는 한 편, 인박스 수집 복구 흐름은 앞 N편을 묶어 loadJourneyCardsData로).
 * 단계 규칙·노트 대기 술어는 여기 적지 않는다 — getJourneyStage·isAwaitingNotes(T1) 한 원천.
 *
 * 소비처: /inbox 수집 복구 흐름(src/inbox/load-repair.ts) · nav 뱃지·홈 판단 대기·/status(loadInboxCounts의 repair 흐름) ·
 * Home 정리 블록(T5). 한 요청에서는 cache()로 한 번.
 */
import { cache } from "react";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes, paperEvents } from "@/db/schema";
import { getJourneyStage, isAwaitingNotes, type JourneyStage } from "@/journey/stage";

export type JourneyQueueItem = { paperId: string; title: string | null; stage: Exclude<JourneyStage, "done">; createdAt: Date };
export type JourneyQueue = {
  items: JourneyQueueItem[];
  awaitingNotes: Array<{ paperId: string; title: string | null }>;
  absorbedNotices: Array<{ eventId: string; paperId: string; title: string | null; uploadedAt: Date }>;
  remaining: number;
};

/** 목록 정렬의 첫 키 — 단계 순서는 여정 §3.1 고정 순서다(화면이 임의로 바꾸지 않는다). */
const STAGE_RANK: Record<Exclude<JourneyStage, "done">, number> = { repair: 0, confirm_meta: 1 };

// 2026-10-02 홈 재설계(스펙 §1): 홈 한 요청이 이 큐를 두 번 계산했다 — loadHomeData(정리 칩 재료)와 loadInboxCounts
// (판단 대기·nav 뱃지). React cache()로 요청 단위 dedupe한다(loadInboxCounts와 같은 규율 — 감사 G-3). 요청 밖(데몬·
// 테스트)에서는 cache가 그냥 함수를 부른다. 반환 객체는 같은 요청의 소비처가 나눠 쓰므로 고치지 않는다(읽기 전용).
export const loadJourneyQueue = cache(async function loadJourneyQueue(db: Db): Promise<JourneyQueue> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath, noPdfReason: papers.noPdfReason,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
      createdAt: papers.createdAt,
      mapStatus: papers.mapStatus,
      // full_text는 **유무만** 가져온다(M-1) — 본문 전량을 목록 쿼리로 끌어오면 /inbox 한 번이
      // 수백 편 × 수십 KB다(select-targets의 countPaperQueue가 해시를 SQL에서 계산하는 것과 같은 규율).
      hasFullText: sql<boolean>`${papers.fullText} is not null`,
      noteId: paperNotes.paperId,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id));

  const items: JourneyQueueItem[] = [];
  const awaitingNotes: Array<{ paperId: string; title: string | null }> = [];
  for (const r of rows) {
    const stage = getJourneyStage({
      status: r.status,
      pdfPath: r.pdfPath,
      noPdfReason: r.noPdfReason,
      metaSource: r.metaSource,
      metaConfirmedAt: r.metaConfirmedAt,
    });
    if (stage === "done") {
      if (isAwaitingNotes({
        stage, status: r.status, hasFullText: r.hasFullText === true, mapStatus: r.mapStatus,
        hasNote: r.noteId != null,
      })) {
        awaitingNotes.push({ paperId: r.id, title: r.title });
      }
      continue;
    }
    // 처리 중(processing)인 논문은 큐에 세우지 않는다 — 기계가 돌리는 중이라 사람이 할 일이 없다(인박스 스펙 H6:
    // "기계가 끝내지 못한 것"만 대기다). pdf가 아직 없는 업로드 직후·다시 시도 직후가 여기 걸렸다(단계 판정은
    // 그대로 repair라 논문 페이지의 카드는 "처리 중"으로 말한다 — repair-mode.ts). 실패하면 status가 failed로 바뀌어 다시 선다.
    if (r.status === "processing") continue;
    items.push({ paperId: r.id, title: r.title, stage, createdAt: r.createdAt });
  }
  items.sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || a.createdAt.getTime() - b.createdAt.getTime());

  const noticeRows = await db
    .select({ eventId: paperEvents.id, paperId: paperEvents.paperId, title: papers.title, detail: paperEvents.detail, createdAt: paperEvents.createdAt })
    .from(paperEvents)
    .innerJoin(papers, eq(papers.id, paperEvents.paperId))
    .where(and(eq(paperEvents.kind, "absorbed_duplicate"), isNull(paperEvents.acknowledgedAt)))
    .orderBy(asc(paperEvents.createdAt));
  const absorbedNotices = noticeRows.map((r) => {
    const raw = (r.detail as { uploadedAt?: string } | null)?.uploadedAt;
    const parsed = raw ? new Date(raw) : null;
    return {
      eventId: r.eventId, paperId: r.paperId, title: r.title,
      // detail은 jsonb(문자열로 착지) — 못 읽으면 이벤트 시각으로 폴백한다(알림을 통째로 잃지 않게).
      uploadedAt: parsed && !Number.isNaN(parsed.getTime()) ? parsed : r.createdAt,
    };
  });

  return { items, awaitingNotes, absorbedNotices, remaining: items.length };
});
