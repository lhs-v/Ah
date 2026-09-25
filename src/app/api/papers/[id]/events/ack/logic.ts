/**
 * POST /api/papers/[id]/events/ack 본체 — 여정 §6.3 흡수 알림 [닫기]·§10.
 *
 * acknowledged_at 한 칸이 전부다. 경로의 논문 id와 이벤트의 paper_id를 **같은 WHERE에서** 대조해
 * 남의 논문 알림을 닫을 수 없게 한다(0행 → 404 — 존재 여부를 따로 묻지 않는 것이 요점: 두 쿼리로
 * 나누면 "있지만 네 것이 아니다"를 밖에서 구별할 수 있게 된다).
 *
 * 멱등: 이미 닫힌 알림을 다시 닫아도 1행이 갱신되어 ok다. 카드 처리 API의 "이미 처리 → 409"(§4)와
 * 성격이 다르다 — 닫기는 상태를 다투는 편집이 아니라 읽음 표시고, 두 탭에서 닫혔다고 오류를 보여
 * 줄 이유가 없다.
 *
 * uuid 검증은 @/lib/uuid isUuid 한 벌(정규식 두 벌 금지 — 감사 A74). 경로 id가 uuid가 아니면 이벤트를 찾을 수 없으므로 404로 접는다.
 */
import { and, eq } from "drizzle-orm";
import { paperEvents } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/lib/uuid";

export type EventAckResult =
  | { ok: true }
  | { ok: false; status: 400 | 404; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function ackPaperEvent(db: Db, paperId: string, eventId: unknown): Promise<EventAckResult> {
  if (!isUuid(eventId)) return { ok: false, status: 400, error: "eventId는 uuid 형식이어야 합니다" };
  if (!isUuid(paperId)) return { ok: false, status: 404, error: "not_found", message: "이벤트 없음" };

  const updated = await db
    .update(paperEvents)
    .set({ acknowledgedAt: new Date() })
    .where(and(eq(paperEvents.id, eventId), eq(paperEvents.paperId, paperId)))
    .returning({ id: paperEvents.id });
  if (updated.length === 0) return { ok: false, status: 404, error: "not_found", message: "이벤트 없음" };
  return { ok: true };
}
