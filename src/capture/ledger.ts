/**
 * 포착 원장 읽기(스펙 §4-5·§5) — 인박스 수집 복구 카드(unresolved)·대기 수가 같은 술어 한 벌(UNRESOLVED_CAPTURE)을 쓴다.
 * 서버 전용(DB). 포착 본체(capture.ts — S2·생성 경로)를 import하지 않는다: 대기 수는 layout이 매 요청 읽는다(loadInboxCounts).
 */
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import type { CaptureSurface } from "./vocab";

/** unresolved 원장 행(인박스 수집 복구 카드의 재료) 술어 — paper_id null ∧ undone_at null. 카드 로더·카운트가 같은 한 벌을 쓴다. */
export const UNRESOLVED_CAPTURE = and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt));

/** 인박스 카드 재료 — 직렬화형(시각은 ISO). */
export type UnresolvedCapture = {
  id: string; refRaw: string; why: string; surface: CaptureSurface | null; topic: string | null; capturedAt: string;
};

/** unresolved 원장 행 수 — 인박스 repair 대기 수에 더한다(사람이 arXiv ID를 넣거나 무시해야 끝나는 일). */
export async function countUnresolvedCaptures(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(paperCaptures).where(UNRESOLVED_CAPTURE);
  return Number(row?.n ?? 0);
}

/** 논문 한 편의 최신 원장 행(논문 페이지 머리말 입장 배지의 대화 포착 갈래 "대화에서(앱·10-19)"의 출처 낱말 — display-helpers entryBadge) — 되돌린 행도 포함한다: 배지는 들어온 경로의 기록이다
 *  (서지 출처 배지 metaSourceBadge와 같은 판단 — 되돌리기는 지도에서 뺀 것이지 대화에서 온 사실을 지우지 않는다). 없으면 null. */
export async function latestCaptureOf(db: Db, paperId: string): Promise<{ surface: CaptureSurface | null; capturedAt: Date } | null> {
  const [row] = await db.select({ surface: paperCaptures.surface, capturedAt: paperCaptures.capturedAt }).from(paperCaptures)
    .where(eq(paperCaptures.paperId, paperId)).orderBy(desc(paperCaptures.capturedAt), desc(paperCaptures.id)).limit(1);
  return row ? { surface: row.surface ?? null, capturedAt: row.capturedAt } : null;
}

/** unresolved 원장 행 — 먼저 들어온 순(대기열), 앞 limit개. */
export async function listUnresolvedCaptures(db: Db, limit: number): Promise<UnresolvedCapture[]> {
  if (limit <= 0) return [];
  const rows = await db.select().from(paperCaptures).where(UNRESOLVED_CAPTURE)
    .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id)).limit(limit);
  return rows.map((r) => ({
    id: r.id, refRaw: r.refRaw, why: r.why, surface: r.surface ?? null, topic: r.topic ?? null, capturedAt: r.capturedAt.toISOString(),
  }));
}
