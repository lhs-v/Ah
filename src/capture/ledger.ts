/**
 * 포착 원장 읽기(스펙 §4-5·§5) — 인박스 수집 복구 카드(unresolved)·대기 수가 같은 술어 한 벌(UNRESOLVED_CAPTURE)을 쓴다.
 * S2가 알아본 ref는 카드가 아니다 — arXiv 논문이든 아니든 서재 논문으로 들어간다(2026-11-25 — arXiv에 없는 논문은 수집 입구 collectPaper, 공개 PDF가
 * 없으면 서지만 있는 논문 · src/capture/capture.ts). 그래서 카드는 S2가 모르거나 아직 답하지 못한 ref뿐이다(옛 "서재 밖 논문" 회색 목록은 걷었다).
 * 서버 전용(DB). 포착 본체(capture.ts — S2·생성 경로)를 import하지 않는다: 대기 수는 layout이 매 요청 읽는다(loadInboxCounts).
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import type { CaptureSurface } from "./vocab";

/** unresolved 원장 행(인박스 수집 복구 카드의 재료) 술어 — paper_id null ∧ undone_at null ∧ S2 서지 없음(s2_record null — S2가 모르거나 아직 답하지 않은
 *  ref). 카드 로더·카운트·관측 일지(못 찾은 별)가 같은 한 벌을 쓴다. S2 서지가 있는데 논문에 닿지 않은 행은 0079 전의 옛 행뿐이다(그때는 서재 밖 논문으로
 *  원장에만 남았다) — 할 일이 아니라 백필(scripts/backfill-capture-s2.ts)이 서재에 들인다. 새 포착은 들인 뒤에 행을 쓰므로 이런 행을 남기지 않는다. */
export const UNRESOLVED_CAPTURE = and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt), isNull(paperCaptures.s2Record));

/** 같은 ref 판정 열쇠 — ref_raw 앞뒤 공백을 걷어낸 값(인박스 카드는 ref 단위, 2026-10-23 일지 2묶음 F). */
export const refKeyOf = (refRaw: string) => refRaw.trim();
/** SQL 쪽 같은 ref 술어 — trim(ref_raw) = 열쇠. 재시도·무시가 같은 ref의 다른 unresolved 행에 같은 처리를 할 때 쓴다(actions.ts). */
export const sameRef = (refRaw: string) => sql`trim(${paperCaptures.refRaw}) = ${refKeyOf(refRaw)}`;

/** 인박스 카드 재료 — 직렬화형(시각은 ISO). ref 단위: 대표 = 그 ref의 **가장 이른** unresolved 행, repeats = 그 ref의 unresolved 행 수,
 *  lastCapturedAt = 그중 가장 늦은 시각(다른 대화가 같은 ref를 다시 포착하면 행이 는다 — 카드는 한 장). */
export type UnresolvedCapture = {
  id: string; refRaw: string; why: string; surface: CaptureSurface | null; topic: string | null; capturedAt: string;
  repeats: number; lastCapturedAt: string;
};

/** unresolved 대기 수 = 서로 다른 ref 수 — 인박스 repair 대기 수에 더한다(사람이 arXiv ID를 넣거나 무시해야 끝나는 일). */
export async function countUnresolvedCaptures(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(distinct trim(${paperCaptures.refRaw}))` }).from(paperCaptures).where(UNRESOLVED_CAPTURE);
  return Number(row?.n ?? 0);
}

/** 논문 한 편의 최신 원장 행(논문 페이지 머리말 입장 배지의 대화 포착 갈래 "대화에서(앱·10-19)"의 출처 낱말 — display-helpers entryBadge) — 되돌린 행도 포함한다: 배지는 들어온 경로의 기록이다
 *  (서지 출처 배지 metaSourceBadge와 같은 판단 — 되돌리기는 지도에서 뺀 것이지 대화에서 온 사실을 지우지 않는다). 없으면 null. */
export async function latestCaptureOf(db: Db, paperId: string): Promise<{ surface: CaptureSurface | null; capturedAt: Date } | null> {
  const [row] = await db.select({ surface: paperCaptures.surface, capturedAt: paperCaptures.capturedAt }).from(paperCaptures)
    .where(eq(paperCaptures.paperId, paperId)).orderBy(desc(paperCaptures.capturedAt), desc(paperCaptures.id)).limit(1);
  return row ? { surface: row.surface ?? null, capturedAt: row.capturedAt } : null;
}

/** unresolved 카드 — ref 단위(같은 trim(ref_raw)를 한 장으로), 대표 행이 먼저 들어온 순(대기열), 앞 limit장.
 *  unresolved 행은 사람이 처리할 때까지만 남는 작은 집합이라(10-23 실측 68행) 전부 읽어 묶는다. */
export async function listUnresolvedCaptures(db: Db, limit: number): Promise<UnresolvedCapture[]> {
  if (limit <= 0) return [];
  const rows = await db.select().from(paperCaptures).where(UNRESOLVED_CAPTURE)
    .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id));
  const byRef = new Map<string, UnresolvedCapture>();
  for (const r of rows) {
    const k = refKeyOf(r.refRaw);
    const at = r.capturedAt.toISOString();
    const cur = byRef.get(k);
    if (cur) {
      cur.repeats++;
      cur.lastCapturedAt = at; // 시각 오름차순이라 뒤에 온 행이 더 늦다
      continue;
    }
    byRef.set(k, {
      id: r.id, refRaw: r.refRaw, why: r.why, surface: r.surface ?? null, topic: r.topic ?? null, capturedAt: at,
      repeats: 1, lastCapturedAt: at,
    });
  }
  return [...byRef.values()].slice(0, limit);
}
