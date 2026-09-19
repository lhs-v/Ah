/**
 * 여정 큐 로더(스펙 §6.1) — "아직 안 끝난 논문 목록"의 단일 원천.
 *
 * 비용 설계: papers 투영 1방(+노트 left join) + pending 카드 수 group by 1방. 논문마다 카드를 읽지
 * 않는다(카드 데이터는 화면이 펼친 한 편만 loadJourneyCardData로 읽는다 — §6.1 D-T4-4).
 * 단계 규칙·노트 대기 술어는 여기 적지 않는다 — getJourneyStage·isAwaitingNotes(T1) 한 원천.
 *
 * 소비처: /inbox(목록) · nav 뱃지·/status(loadOpsQueueCounts) · Home 정리 블록(T5).
 */
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes, paperEvents, classifyInbox, JOURNEY_SUGGEST_KINDS } from "@/db/schema";
import { getJourneyStage, isAwaitingNotes, type JourneyStage } from "@/journey/stage";
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

export type JourneyQueueItem = { paperId: string; title: string | null; stage: Exclude<JourneyStage, "done">; createdAt: Date };
export type JourneyQueue = {
  items: JourneyQueueItem[];
  awaitingNotes: Array<{ paperId: string; title: string | null }>;
  absorbedNotices: Array<{ eventId: string; paperId: string; title: string | null; uploadedAt: Date }>;
  remaining: number;
};

/** 목록 정렬의 첫 키 — 단계 순서는 스펙 §3.1 고정 순서다(화면이 임의로 바꾸지 않는다). */
const STAGE_RANK: Record<Exclude<JourneyStage, "done">, number> = {
  repair: 0, confirm_meta: 1, classify: 2, suggest: 3,
};

export async function loadJourneyQueue(db: Db): Promise<JourneyQueue> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
      triageConfirmedAt: papers.triageConfirmedAt, createdAt: papers.createdAt,
      mapStatus: papers.mapStatus,
      // full_text는 **유무만** 가져온다(M-1) — 본문 전량을 목록 쿼리로 끌어오면 /inbox 한 번이
      // 수백 편 × 수십 KB다(select-targets의 countBacklog가 해시를 SQL에서 계산하는 것과 같은 규율).
      hasFullText: sql<boolean>`${papers.fullText} is not null`,
      noteId: paperNotes.paperId, suggestVersion: paperNotes.suggestVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id));

  // 논문별 pending 제안 수 — payload->>'paperId' group by 1방(R13 jsonb 스캔의 그 경로. 승격이
  // 필요해지면 schema 도크의 G2 처방(paperId 컬럼 승격)이 그대로 이 쿼리를 대체한다).
  const paperIdExpr = sql<string>`${classifyInbox.payload}->>'paperId'`;
  const counts = await db
    .select({ paperId: paperIdExpr, n: count() })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, [...JOURNEY_SUGGEST_KINDS])))
    .groupBy(paperIdExpr);
  const pendingOf = new Map(counts.map((r) => [r.paperId, Number(r.n)] as const));

  const items: JourneyQueueItem[] = [];
  const awaitingNotes: Array<{ paperId: string; title: string | null }> = [];
  for (const r of rows) {
    const stage = getJourneyStage({
      status: r.status,
      pdfPath: r.pdfPath,
      metaSource: r.metaSource,
      metaConfirmedAt: r.metaConfirmedAt,
      triageConfirmedAt: r.triageConfirmedAt,
      pendingSuggestionCount: pendingOf.get(r.id) ?? 0,
    });
    if (stage === "done") {
      if (isAwaitingNotes({
        stage, status: r.status, hasFullText: r.hasFullText === true, mapStatus: r.mapStatus,
        hasNote: r.noteId != null, suggestVersion: r.suggestVersion, currentSuggestVersion: SUGGEST_PROMPT_VERSION,
      })) {
        awaitingNotes.push({ paperId: r.id, title: r.title });
      }
      continue;
    }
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
}
