/**
 * POST /api/papers/[id]/primary-task — 주 태스크를 **바꾸는** 한 트랜잭션(브리프 §4).
 *
 * 구 /triage의 축소판이다. 주 태스크는 이제 사람에게 묻지 않고 자동으로 결정되므로(CWC 첫 태스크 →
 * 노트 연결 제안의 첫 태스크), 이 API가 하는 일은 "자동 결정이 틀렸을 때 사람이 고르는 것" 하나뿐이다.
 * 그래서 구 본문 셋(skip·candidateTaskId·whyNote)과 구 부수효과 셋(triage_confirmed_at·why_note·
 * map_status)이 전부 빠졌다 — 지도 입장은 파이프라인 말단이 하고(ingest/queue.ts enterMap),
 * "왜 보는가"는 업로드 독·PATCH /api/papers/[id]/why가 쓴다.
 *
 * 이 논문에 **안 붙은 태스크**는 400이다(링크 없는 primary를 만들어 주지 않는다 — 구 logic의 같은 판단).
 * 붙이는 일은 수확·노트 승인의 몫이고, 여기는 이미 있는 링크들 사이의 배치만 바꾼다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 **커밋**한다. 중간 가드에서 그냥 return하면
 * 앞선 UPDATE가 살아남는다(전부 false인데 true가 없는 상태 = primary 유실). 그래서 실패는 전부
 * PrimaryTaskAbort throw로 빠져나가고, 바깥 catch가 그 결과를 HTTP 상태로 되돌린다.
 */
import { and, eq } from "drizzle-orm";
import { paperTasks, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/lib/uuid";
// uuid 관문은 저자 모듈의 것을 그대로 쓴다(events/ack과 같은 관례) — 형식이 아닌 문자열이 그대로
// 쿼리로 내려가면 Postgres가 `invalid input syntax for type uuid`로 던져 **500**이 된다(M-3).
// 사용자의 잘못을 서버 고장으로 보고하는 셈이고, /status 이력에도 오류로 남는다.

export type PrimaryTaskBody = { taskId?: string };
// 404는 오류 계약 단일화(감사 B6 이월 5)를 따른다 — { error: "not_found", message } · 400은 형식 문구 그대로.
export type PrimaryTaskResult = { ok: true } | { ok: false; status: 400 | 404; error: string; message?: string };

class PrimaryTaskAbort extends Error {
  constructor(readonly result: Extract<PrimaryTaskResult, { ok: false }>) {
    super(result.error);
  }
}

export async function setPrimaryTask(db: Db, paperId: string, body: PrimaryTaskBody): Promise<PrimaryTaskResult> {
  // 형식 관문은 트랜잭션 **밖**이다 — 열 이유가 없는 요청으로 커넥션을 잡지 않는다.
  // paperId부터 본다: uuid가 아닌 경로 조각이 그대로 where절에 내려가면 Postgres가 던져 **500**이
  // 된다(M-3). 이 경로의 응답 표에 400 URL은 없고 "그런 논문 없음"과 결말이 같으므로 404다
  // (status 라우트의 같은 판단).
  if (!isUuid(paperId)) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  if (typeof body.taskId !== "string" || body.taskId === "") {
    return { ok: false, status: 400, error: "taskId가 필요합니다" };
  }
  if (!isUuid(body.taskId)) return { ok: false, status: 400, error: "taskId는 uuid 형식이어야 합니다" };
  const taskId = body.taskId;

  try {
    return await db.transaction(async (tx): Promise<PrimaryTaskResult> => {
      const [paper] = await tx.select({ id: papers.id }).from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new PrimaryTaskAbort({ ok: false, status: 404, error: "not_found", message: "논문 없음" });

      const [link] = await tx
        .select({ taskId: paperTasks.taskId })
        .from(paperTasks)
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, taskId)));
      if (!link) throw new PrimaryTaskAbort({ ok: false, status: 400, error: "이 논문의 태스크가 아님" });

      // 전부 내리고 하나만 올린다 — "하나만 참"을 두 UPDATE로 보장(한 트랜잭션이라 중간 상태는 안 보인다).
      await tx.update(paperTasks).set({ isPrimary: false }).where(eq(paperTasks.paperId, paperId));
      await tx
        .update(paperTasks)
        .set({ isPrimary: true })
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, taskId)));
      return { ok: true };
    });
  } catch (e) {
    if (e instanceof PrimaryTaskAbort) return e.result;
    throw e;
  }
}
