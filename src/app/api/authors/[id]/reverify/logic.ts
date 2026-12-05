/**
 * POST /api/authors/[id]/reverify 본체(저자 스펙 §5.3) — 정체성 재검증은 **사용자 명시 행위**다(되돌리기가
 * identity_checked_at을 유지하는 이유의 반대편: 여기서만 마커를 내린다). 페이지는 ambiguous·reverted·
 * attempts ≥ 3에서만 버튼을 노출하지만 API는 상태를 안 가른다(사람이 눌렀으면 그 판단을 따른다 —
 * 멱등: 이미 내려간 마커를 다시 내려도 오류가 아니다).
 *
 * 트랜잭션: identity_checked_at = null(최초 버킷 §4.2 ③ 재진입) · verify_attempts = 0(기아 해제) ·
 * profile_refresh_requested_at = null(재검증이 대기 중인 갱신 요청을 **대체**한다 — 정체성부터 다시 정하고,
 * 갱신이 필요한지는 최초 회차의 판정이 정한다. 안 내리면 ambiguous 판정 뒤에도 플래그가 살아남아 갱신
 * 버킷으로 새던 자리 — §5.1 신원 미확정은 갱신하지 않는다) + requestJobRun(tx, "verify.author")(refresh와 같은 잡 수동 요청 —
 * 실행 구조 리뉴얼 Task 10). profile_snapshot이 null이면(correct 되돌리기 직후) 최초 버킷 술어가 스냅샷을 요구하므로
 * 다음 저자 수확 회차 뒤 선정된다 — 여기서 검사하지 않는다(페이지 문구 "재수확 대기").
 */
import { and, eq, isNull } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import { runNowResponse, type RunNowResponse } from "../author-identity";
import { isUuid } from "@/lib/uuid";

export type ReverifyResult = RunNowResponse | { ok: false; status: 400 | 404; error: string; message?: string };

export async function requestReverify(db: Db, authorId: string): Promise<ReverifyResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  const queued = await db.transaction(async (tx) => {
    const updated = await tx
      .update(authors)
      .set({ identityCheckedAt: null, verifyAttempts: 0, profileRefreshRequestedAt: null })
      .where(and(eq(authors.id, authorId), isNull(authors.mergedIntoId))) // 합쳐진 행은 검증 대상이 아니다(저자 스펙 §17)
      .returning({ id: authors.id });
    if (updated.length === 0) return null;
    return requestJobRun(tx, "verify.author");
  });
  if (queued == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  return runNowResponse(queued);
}
