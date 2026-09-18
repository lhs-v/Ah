/**
 * POST/DELETE /api/institutions/[id]/refresh 본체(기관 스펙 §6 표 1행) — 저자 refresh/logic.ts 동형.
 * 버튼은 **플래그 + runNowRequested**다. 웹은 LLM을 부르지 않는다 — 실제 갱신은 다음 러너 틱의 기관
 * 검증기 refresh 버킷(§5.2 버킷 2)이 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → merged_into_id IS NULL(409 — 흡수된 기관은 §5.2 버킷 2·3 술어가
 * 아예 제외한다: 플래그를 세워도 영원히 안 집힌다. 탈출구는 흡수처 기관의 갱신 버튼이다) →
 * profile_checked_at NOT NULL(409 — 최초 프로필이 아직이면 initial 버킷의 몫이다).
 * **흡수를 먼저** 보는 이유(D8): 흡수된 기관은 checked_at을 세울 경로 자체가 없어 "최초 대기" 안내가
 * "기다리면 된다"는 거짓을 말한다.
 *
 * 트랜잭션: profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §5.6) ·
 * updatePolicy({ runNowRequested: true })(정책 API "true로만" 규칙 — 저자 refresh와 같은 명시 예외).
 */
import { eq } from "drizzle-orm";
import { institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { updatePolicy } from "@/notes/policy-store";
import {
  isUuid, loadInstitution, runNowResponse, MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, type RunNowResponse,
} from "../../institution-api";

export type RefreshResult = RunNowResponse | { ok: false; status: 400 | 404 | 409; error: string };

export async function requestInstitutionRefresh(db: Db, institutionId: string): Promise<RefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const row = await loadInstitution(db, institutionId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
  if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_BLOCKED_ERROR };
  if (row.profileCheckedAt == null) return { ok: false, status: 409, error: PROFILE_PENDING_ERROR };

  // 플래그와 runNow가 한 트랜잭션(저자 refresh:41 근거) — 둘 중 하나만 남으면 "죽어 보이는 버튼"이다.
  const policy = await db.transaction(async (tx) => {
    await tx.update(institutions)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutions.id, institutionId));
    return updatePolicy(tx, { runNowRequested: true });
  });
  return runNowResponse(policy);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 상태기 requested 단계의 "요청 취소" — 플래그만 내린다. runNowRequested는 **건드리지 않는다**(웹은
 * false를 못 세운다 — 정책 API 규칙; 러너가 깨어나 대상 0건이면 그냥 끝난다). 흡수 기관도 막지 않는다:
 * 플래그를 내리는 것은 어떤 상태에서도 해롭지 않다(요청 자체를 거둬들이는 행위).
 */
export async function cancelInstitutionRefresh(db: Db, institutionId: string): Promise<CancelRefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const updated = await db.update(institutions)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(institutions.id, institutionId))
    .returning({ id: institutions.id });
  if (updated.length === 0) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
  return { ok: true };
}
