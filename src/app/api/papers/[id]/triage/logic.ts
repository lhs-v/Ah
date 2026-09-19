/**
 * 스펙 §4.C — 분류 카드 확인 한 트랜잭션. 이 호출이 "지도 입장"을 겸한다(§3.3: 확인도 건너뛰기도
 * mapStatus='active').
 *
 * 순서: (a) 논문 실존 404 → (b) 이미 확인 409 → (c) skip이면 분류 단계 건너뜀 → (d) primary 갱신
 * **또는** 후보 승인 → (e) triage_confirmed_at·why_note·map_status.
 *
 * (d)의 두 갈래는 배타다: 이미 태스크가 붙은 논문은 primary를 고르고(라디오), 0개인 논문은 후보를
 * 승인한다. 후보 갈래가 링크를 **직접 삽입하지 않는** 이유: 그 자리의 규칙(태스크 실존 검증·
 * isPrimary 계산·인박스 행 approved)은 이미 approveUnclassifiedPaper 한 벌이고, 두 번째 사본을
 * 만들면 단건 /api/classify 승인과 조용히 갈라진다. 그래서 pending unclassified_paper 행을 찾아
 * **그 함수에 위임**하고, 행이 없으면 400으로 정직하게 실패한다. API는 제안 행을 만들지 않는다 —
 * §4.C대로 T4 Step 2의 loadJourneyCardData가 proposeForPaper(멱등)로 행을 먼저 만든다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 **커밋**한다. 중간 가드에서 그냥 return하면
 * 앞선 UPDATE가 살아남는다(primary만 바뀌고 확인 시각은 없는 반쪽 상태). 그래서 실패는 전부
 * TriageAbort throw로 빠져나가고, 바깥 catch가 그 결과를 HTTP 상태로 되돌린다.
 */
import { and, eq, sql } from "drizzle-orm";
import { classifyInbox, paperTasks, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { approveUnclassifiedPaper } from "@/classify/my-areas";
// uuid 관문은 저자 모듈의 것을 그대로 쓴다(events/ack과 같은 관례) — 형식이 아닌 문자열이 그대로
// 쿼리로 내려가면 Postgres가 `invalid input syntax for type uuid`로 던져 **500**이 된다(M-3).
// 사용자의 잘못을 서버 고장으로 보고하는 셈이고, /status 이력에도 오류로 남는다.
import { isUuid } from "@/app/api/authors/[id]/author-identity";

export type TriageBody = { primaryTaskId?: string; candidateTaskId?: string; whyNote?: string; skip?: boolean };
export type TriageResult = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string };

/** "왜 보는가" 한 줄 상한(§4.C) — rejectSuggestion의 사유 상한과 같은 300. */
const WHY_NOTE_MAX = 300;

class TriageAbort extends Error {
  constructor(readonly result: Extract<TriageResult, { ok: false }>) {
    super(result.error);
  }
}

export async function triagePaper(db: Db, paperId: string, body: TriageBody): Promise<TriageResult> {
  // 형식 관문은 트랜잭션 **밖**이다 — 열 이유가 없는 요청으로 커넥션을 잡지 않는다.
  if (body.primaryTaskId !== undefined && !isUuid(body.primaryTaskId)) {
    return { ok: false, status: 400, error: "primaryTaskId는 uuid 형식이어야 합니다" };
  }
  if (body.candidateTaskId !== undefined && !isUuid(body.candidateTaskId)) {
    return { ok: false, status: 400, error: "candidateTaskId는 uuid 형식이어야 합니다" };
  }
  // 건너뛰기도 아니고 고를 것도 안 보낸 요청은 **아무 일도 하지 않으면서 확인만 찍는다**(M-4).
  // 조용히 통과시키면 "분류했다"는 확인 시각만 남고 태스크는 안 붙은 논문이 생긴다 — 그 논문은
  // 카드가 다시 뜨지 않아(멱등 가드 409) 사람이 고칠 손잡이를 잃는다.
  if (body.skip !== true && !body.primaryTaskId && !body.candidateTaskId) {
    return { ok: false, status: 400, error: "태스크를 고르거나 건너뛰기를 선택해야 합니다" };
  }
  try {
    return await db.transaction(async (tx): Promise<TriageResult> => {
      // (a)·(b) — 확인 시각은 멱등 가드다(같은 카드를 두 번 제출해도 두 번 처리되지 않는다).
      const [paper] = await tx
        .select({ id: papers.id, triageConfirmedAt: papers.triageConfirmedAt })
        .from(papers)
        .where(eq(papers.id, paperId));
      if (!paper) throw new TriageAbort({ ok: false, status: 404, error: "논문 없음" });
      if (paper.triageConfirmedAt !== null) throw new TriageAbort({ ok: false, status: 409, error: "이미 확인된 논문" });

      // (c)·(d)
      if (body.skip !== true) {
        if (body.primaryTaskId) {
          const [link] = await tx
            .select({ taskId: paperTasks.taskId })
            .from(paperTasks)
            .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, body.primaryTaskId)));
          // 이 논문에 안 붙은 태스크를 primary로 세우면 링크 없는 primary가 생긴다 — 만들어 주지 않고 400.
          if (!link) throw new TriageAbort({ ok: false, status: 400, error: "이 논문의 태스크가 아님" });
          // 전부 내리고 하나만 올린다 — "하나만 참"을 두 UPDATE로 보장(한 트랜잭션이라 중간 상태는 안 보인다).
          await tx.update(paperTasks).set({ isPrimary: false }).where(eq(paperTasks.paperId, paperId));
          await tx
            .update(paperTasks)
            .set({ isPrimary: true })
            .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, body.primaryTaskId)));
        } else if (body.candidateTaskId) {
          // pending으로 좁혀서 찾는다 — approveUnclassifiedPaper는 행 status를 검사하지 않으므로
          // 이미 처리된 행을 다시 approved로 덮는 경로를 여기서 닫는다.
          const [card] = await tx
            .select({ id: classifyInbox.id })
            .from(classifyInbox)
            .where(
              and(
                eq(classifyInbox.kind, "unclassified_paper"),
                eq(classifyInbox.status, "pending"),
                sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
              ),
            );
          if (!card) throw new TriageAbort({ ok: false, status: 400, error: "미분류 인박스 행 없음" });
          // 링크 생성·isPrimary 계산(기존 primary 0건이면 true)·인박스 approved까지 그 함수가 한다.
          const res = await approveUnclassifiedPaper(tx, card.id, body.candidateTaskId);
          if (!res.ok) throw new TriageAbort({ ok: false, status: 400, error: res.error });
        }
      }

      // (e) — skip 경로도 여기를 지난다. whyNote는 카드가 안 보내면 undefined이고, 오면 저장한다
      // (계약은 하나 — "건너뛰기면 사유를 버린다"는 규칙을 따로 두지 않는다).
      const trimmed = typeof body.whyNote === "string" ? body.whyNote.trim().slice(0, WHY_NOTE_MAX) : "";
      await tx
        .update(papers)
        .set({ triageConfirmedAt: new Date(), whyNote: trimmed === "" ? null : trimmed, mapStatus: "active" })
        .where(eq(papers.id, paperId));
      return { ok: true };
    });
  } catch (e) {
    if (e instanceof TriageAbort) return e.result;
    throw e;
  }
}
