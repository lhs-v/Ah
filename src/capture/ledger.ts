/**
 * 포착 원장 읽기(스펙 §4-5·§5) — 인박스 수집 복구 카드(unresolved)·대기 수가 같은 술어 한 벌(UNRESOLVED_CAPTURE)을 쓴다. 서재 밖 논문
 * (S2가 알아봤는데 arXiv 판이 없는 ref — 2026-11-24)은 카드가 아니라 기록이라 그 술어에서 빠지고, 같은 흐름의 회색 목록이 OUTSIDE_LIBRARY_CAPTURE
 * 한 벌로 읽는다(listOutsideCaptures — 대기 수에 들지 않는다).
 * 서버 전용(DB). 포착 본체(capture.ts — S2·생성 경로)를 import하지 않는다: 대기 수는 layout이 매 요청 읽는다(loadInboxCounts).
 */
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import { cmpStr } from "@/lib/cmp";
import type { CaptureS2Record, CaptureSurface } from "./vocab";

/** 논문에 닿지 않았고(paper_id null) 무시·되돌림도 아닌(undone_at null) 원장 행 — 카드와 회색 목록이 이 위에서 갈린다. */
const OPEN_CAPTURE = and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt));

/** unresolved 원장 행(인박스 수집 복구 카드의 재료) 술어 — paper_id null ∧ undone_at null ∧ 서재 밖 논문 아님(s2_record null — S2가 모르거나
 *  아직 답하지 않은 ref). 카드 로더·카운트가 같은 한 벌을 쓴다. */
export const UNRESOLVED_CAPTURE = and(OPEN_CAPTURE, isNull(paperCaptures.s2Record));
/** 서재 밖 논문 원장 행(수집 복구의 회색 목록 — 할 일이 아니라 기록) — paper_id null ∧ undone_at null ∧ S2가 알아봤는데 arXiv 판이 없다(s2_record). */
export const OUTSIDE_LIBRARY_CAPTURE = and(OPEN_CAPTURE, isNotNull(paperCaptures.s2Record));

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

/** 서재 밖 논문 한 줄의 열쇠 — S2 논문 id(같은 논문을 DOI로도 제목으로도 포착하면 한 줄 — 2026-11-24 셈 실측), 없으면 ref(trim). 관측 일지도 같은 열쇠로 센다. */
export const outsideKeyOf = (record: CaptureS2Record | null, refRaw: string): string => (record?.s2Id ? `s2:${record.s2Id}` : refKeyOf(refRaw));

/** 서재 밖 논문 한 편(회색 목록 한 줄 — 직렬화형, 시각은 ISO). 논문 단위(outsideKeyOf): refs = 그 논문을 가리킨 ref(trim)들(먼저 포착한 순),
 *  record = S2 서지(가장 최근에 답한 행의 것), repeats = 원장 행 수(몇 번 포착했나), why·lastCapturedAt = 가장 늦게 포착한 행의 이유·시각. */
export type OutsideCapture = { key: string; refs: string[]; record: CaptureS2Record; repeats: number; why: string; lastCapturedAt: string };

/** 서재 밖 논문 — 논문 단위, 가장 늦게 포착한 순(최근에 다룬 논문이 위). 기록이라 상한 없이 전부(원장 규모 수백 행 — 카드 재료처럼 무겁지 않다). */
export async function listOutsideCaptures(db: Db): Promise<OutsideCapture[]> {
  const rows = await db.select().from(paperCaptures).where(OUTSIDE_LIBRARY_CAPTURE)
    .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id));
  const byPaper = new Map<string, OutsideCapture & { checkedAt: number }>();
  for (const r of rows) {
    const record = r.s2Record!;
    const key = outsideKeyOf(record, r.refRaw);
    const ref = refKeyOf(r.refRaw);
    const checkedAt = r.s2CheckedAt?.getTime() ?? 0;
    const cur = byPaper.get(key);
    if (!cur) {
      byPaper.set(key, { key, refs: [ref], record, repeats: 1, why: r.why, lastCapturedAt: r.capturedAt.toISOString(), checkedAt });
      continue;
    }
    if (!cur.refs.includes(ref)) cur.refs.push(ref);
    cur.repeats++;
    cur.why = r.why; // 시각 오름차순 — 뒤에 온 행이 더 늦다
    cur.lastCapturedAt = r.capturedAt.toISOString();
    if (checkedAt >= cur.checkedAt) { cur.record = record; cur.checkedAt = checkedAt; }
  }
  return [...byPaper.values()]
    .sort((a, b) => cmpStr(b.lastCapturedAt, a.lastCapturedAt) || cmpStr(a.key, b.key))
    .map(({ key, refs, record, repeats, why, lastCapturedAt }) => ({ key, refs, record, repeats, why, lastCapturedAt }));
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
