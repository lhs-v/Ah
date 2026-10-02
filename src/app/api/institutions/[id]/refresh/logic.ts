/**
 * POST/DELETE /api/institutions/[id]/refresh 본체(기관 스펙 §6 표 1행) — 저자 refresh/logic.ts 동형.
 * 버튼은 **플래그 + 잡 수동 요청**이다. 웹은 LLM을 부르지 않는다 — 실제 갱신은 상주 러너가 verify.institution
 * 잡 1단위로 기관 검증기 refresh 버킷(§5.2 버킷 2)에서 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → merged_into_id IS NULL(409 — 흡수된 기관은 §5.2 버킷 2·3 술어가
 * 아예 제외한다: 플래그를 세워도 영원히 안 집힌다. 탈출구는 흡수처 기관의 갱신 버튼이다) →
 * profile_checked_at NULL 갈래 둘.
 * **흡수를 먼저** 보는 이유(D8): 흡수된 기관은 checked_at을 세울 경로 자체가 없어 "최초 대기" 안내가
 * "기다리면 된다"는 거짓을 말한다.
 *
 * checked_at이 NULL일 때(최초 프로필 전):
 *   - attempts < 상한 → 409(기다리면 initial 버킷이 집는다 — 버튼이 할 일이 없다)
 *   - attempts ≥ 상한 → **리셋 탈출구**(§5.6): initial 버킷 술어가 `verify_attempts < 상한`이라 파싱 실패 3연속이면
 *     SQL 없이는 영원히 안 집힌다(저자의 reverify·별칭의 repromote에 해당하는 경로가 기관 프로필엔 없었다).
 *     verify_attempts = 0 + 수동 요청만 세운다 — `profile_refresh_requested_at`은 **세우지 않는다**:
 *     checked_at이 NULL인 채 플래그만 서면 refresh 버킷(checked NOT NULL 술어)엔 안 잡히고 화면만 "요청됨"으로
 *     거짓말한다. 재선정은 initial 버킷의 몫이다.
 *
 * 트랜잭션: profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §5.6) ·
 * requestJobRun(tx, "verify.institution")(job_policy.manual_requested_at + NOTIFY — 실행 구조 리뉴얼 Task 10).
 */
import { eq } from "drizzle-orm";
import { INSTITUTION_VERIFY_MAX_ATTEMPTS, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import {
  loadInstitution, runNowResponse, MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, type RunNowResponse,
} from "../../institution-api";
import { isUuid } from "@/lib/uuid";

export type RefreshResult = RunNowResponse | { ok: false; status: 400 | 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function requestInstitutionRefresh(db: Db, institutionId: string): Promise<RefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  const row = await loadInstitution(db, institutionId);
  if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.institution };
  if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_BLOCKED_ERROR };
  if (row.profileCheckedAt == null) {
    if (row.verifyAttempts < INSTITUTION_VERIFY_MAX_ATTEMPTS) return { ok: false, status: 409, error: PROFILE_PENDING_ERROR };
    // 최초 프로필 소진 탈출구 — attempts만 0으로(플래그는 세우지 않는다: initial 버킷이 재선정한다).
    const reset = await db.transaction(async (tx) => {
      await tx.update(institutions).set({ verifyAttempts: 0 }).where(eq(institutions.id, institutionId));
      return requestJobRun(tx, "verify.institution");
    });
    return runNowResponse(reset);
  }

  // 플래그와 수동 요청이 한 트랜잭션(저자 refresh 근거) — 둘 중 하나만 남으면 "죽어 보이는 버튼"이다.
  const queued = await db.transaction(async (tx) => {
    await tx.update(institutions)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutions.id, institutionId));
    return requestJobRun(tx, "verify.institution");
  });
  return runNowResponse(queued);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string; message?: string };

/**
 * 상태기 requested 단계의 "요청 취소" — 플래그만 내린다. 수동 요청 표지는 **건드리지 않는다**(지우는 것은
 * 1단위를 돈 데몬의 몫 — 대상 0건이면 그냥 끝난다). 흡수 기관도 막지 않는다: 플래그를 내리는 것은 어떤
 * 상태에서도 해롭지 않다(요청 자체를 거둬들이는 행위).
 */
export async function cancelInstitutionRefresh(db: Db, institutionId: string): Promise<CancelRefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  const updated = await db.update(institutions)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(institutions.id, institutionId))
    .returning({ id: institutions.id });
  if (updated.length === 0) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.institution };
  return { ok: true };
}
