/**
 * 포착 원장의 사람 행동(스펙 §4-3·§4-6·§5) — 인박스 수집 복구 카드의 [포착 재시도]·[무시]와 서재 소식 카드의 [되돌리기].
 * route는 얇게(src/app/api/capture/[id]/{retry,undo}/route.ts), 검증·쓰기는 여기.
 *
 *   retryCapture  unresolved 행(paper_id null ∧ undone_at null)에 사람이 arXiv ID를 준다 — 업로드 독과 같은 파서(parseArxivInput)로
 *                 접고, 서재에 같은 arxiv_id가 있으면 그 논문에 잇고 없으면 createExternalPaper. 성공하면 그 행의 paper_id·resolved_by
 *                 (arxiv)를 갱신하고 이유를 why_note에 채우거나 이어 쓴다(capture.ts appendWhyNote 한 벌).
 *   undoCapture   paper_id가 있는 행 = **되돌리기**: 그 논문의 원장 행 전부(아직 안 되돌린 것)에 undone_at, papers.map_status = shelved
 *                 (지도만 제외 — 삭제하지 않는다), 서재 소식 카드(captured_from_chat — 키 capturedFromChatCardKeys: 노트 준비 전·후·옛 키)를 그 자리에서 닫는다
 *                 (다음 잡 회차를 기다리지 않게 — 인용 판정 되돌리기와 같은 관례). 되돌리기 취소는 이번 범위 밖.
 *                 paper_id가 없는 행 = **무시**: 그 행과 같은 ref의 unresolved 행에 undone_at(인박스 카드가 내려간다).
 *   인박스 카드는 ref 단위(2026-10-23 일지 2묶음 F — ledger listUnresolvedCaptures)라 재시도·무시는 같은 trim(ref_raw)의 다른 unresolved 행
 *   전부에 같은 처리를 한다(재시도 = paper_id·resolved_by, 무시 = undone_at).
 */
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures, papers } from "@/db/schema";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { createExternalPaper } from "@/corpus/external-paper";
import { isUuid } from "@/lib/uuid";
import { capturedFromChatCardKeys } from "@/spotlight/kinds";
import { expireByKeys } from "@/spotlight/store";
import { appendWhyNote, findExisting } from "./capture";
import { sameRef } from "./ledger";

export const CAPTURE_ARXIV_ERROR = "arXiv ID 또는 링크가 아닙니다 (예: 2312.11805 · arxiv.org/abs/2312.11805)";

export type CaptureActionResponse = { status: 200 | 201 | 400 | 404 | 409; body: Record<string, unknown> };

/** 404 본문 — 오류 계약(감사 B6: 404 = { error: "not_found", message }). */
const NOT_FOUND = { error: "not_found", message: "포착 기록 없음" };

async function loadRow(db: Db, id: string) {
  if (!isUuid(id)) return null; // 라우트 관문(parseIdParam)을 거치지 않는 호출자(테스트)도 DB에 형식 밖 id를 묻지 않게
  const [row] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, id));
  return row ?? null;
}

/** [포착 재시도] — 201 새 논문 · 200 서재에 있던 논문에 이음 · 400 ID 형식 · 404 행 없음 · 409 이미 풀렸거나 무시됨. */
export async function retryCapture(db: Db, id: string, body: unknown, now: Date = new Date()): Promise<CaptureActionResponse> {
  const raw = (body as { arxivId?: unknown } | null)?.arxivId;
  const arxivId = typeof raw === "string" ? parseArxivInput(raw) : null;
  if (arxivId === null) return { status: 400, body: { error: CAPTURE_ARXIV_ERROR } };
  const row = await loadRow(db, id);
  if (!row) return { status: 404, body: NOT_FOUND };
  if (row.paperId !== null || row.undoneAt !== null) return { status: 409, body: { error: "이미 처리된 포착입니다" } };
  const existing = await findExisting(db, { arxivId });
  // 입장 경로: 대화가 데려온 논문이고(chat_capture), 서재에 들인 손은 arXiv ID를 넣은 사람이다(user).
  const paperId = existing ? existing.id : (await createExternalPaper(db, { arxivId, entry: { via: "chat_capture", by: "user" } })).id;
  // 행이 그 사이 다른 요청으로 풀렸으면 덮지 않는다(조건부 UPDATE — 둘째 요청은 0행).
  const updated = await db.update(paperCaptures).set({ paperId, resolvedBy: "arxiv" })
    .where(and(eq(paperCaptures.id, id), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .returning({ id: paperCaptures.id });
  if (updated.length === 0) return { status: 409, body: { error: "이미 처리된 포착입니다" } };
  await appendWhyNote(db, paperId, row.why, now);
  // ref 단위(일지 2묶음 F): 같은 ref를 다른 대화가 다시 포착한 unresolved 행도 같은 논문에 잇는다 — 카드 한 장이 그 ref 전부를 대표한다.
  //   그 행들의 이유도 원장의 이유라 why_note에 이어 쓴다(appendWhyNote가 같은 문장은 건너뛴다).
  const siblings = await db.update(paperCaptures).set({ paperId, resolvedBy: "arxiv" })
    .where(and(sameRef(row.refRaw), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .returning({ why: paperCaptures.why });
  for (const s of siblings) await appendWhyNote(db, paperId, s.why, now);
  return existing ? { status: 200, body: { paperId, existing: true } } : { status: 201, body: { paperId } };
}

/** [되돌리기]·[무시] — 200 { kind: "undone" | "ignored" } · 404 행 없음 · 409 이미 되돌림. */
export async function undoCapture(db: Db, id: string, now: Date = new Date()): Promise<CaptureActionResponse> {
  const row = await loadRow(db, id);
  if (!row) return { status: 404, body: NOT_FOUND };
  if (row.undoneAt !== null) return { status: 409, body: { error: "이미 되돌린 포착입니다" } };
  if (row.paperId === null) {
    await db.update(paperCaptures).set({ undoneAt: now }).where(and(eq(paperCaptures.id, id), isNull(paperCaptures.undoneAt)));
    // ref 단위(일지 2묶음 F): 같은 ref의 다른 unresolved 행도 함께 무시 — 안 그러면 다음 대표 행이 카드로 다시 선다.
    await db.update(paperCaptures).set({ undoneAt: now })
      .where(and(sameRef(row.refRaw), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)));
    return { status: 200, body: { kind: "ignored" } };
  }
  const paperId = row.paperId;
  await db.update(paperCaptures).set({ undoneAt: now }).where(and(eq(paperCaptures.paperId, paperId), isNull(paperCaptures.undoneAt)));
  await db.update(papers).set({ mapStatus: "shelved" }).where(eq(papers.id, paperId));
  await expireByKeys(db, capturedFromChatCardKeys(paperId), now);
  return { status: 200, body: { kind: "undone", paperId } };
}
