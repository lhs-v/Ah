/**
 * POST /api/authors/[id]/refresh 본체(저자 스펙 §7 — F-2 플래그 관례): 버튼은 **플래그 + 잡 수동 요청**이다.
 * 웹은 LLM·S2·HTTP 실측을 하지 않는다(§7 — 러너의 공급자 호출(src/jobs/llm-call.ts createLlmCaller) 동기·데몬 advisory lock·s2Gate
 * 싱글턴) — 실제 갱신은 상주 러너가 verify.author 잡 1단위로 저자 검증기 refresh 버킷(select 버킷 1)에서 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → identity_checked_at NOT NULL(409 "최초 검증 대기" — refresh 가드
 * UPDATE 술어가 `identity_checked_at IS NOT NULL`이라 세워 봐야 러너가 못 집는다) → identity_verdict ≠
 * 'ambiguous'(409 — §5.1/§5.2: 정체성 미확정 저자는 usage 전용이라 definition·links·소속을 의심스러운
 * 정체성으로 쓰면 안 된다. 탈출구는 갱신이 아니라 확정(identity confirm)·setS2·재검증이다. 화면 상태기도 같은 술어로 버튼을
 * 닫는다 — author-refresh-state.ts AMBIGUOUS_BLOCKED_TEXT). 트랜잭션:
 * profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §4.7) ·
 * requestJobRun(tx, "verify.author")(job_policy.manual_requested_at + NOTIFY `run:verify.author` — 실행 구조
 * 리뉴얼 Task 10. 구 "지금 실행" 플래그는 러너 전체를 깨웠고 검증 예산 0이면 헛걸음이었다 — 이제는 이 잡 하나를 겨눈다).
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import { loadAuthorIdentity, runNowResponse, type RunNowResponse } from "../author-identity";
import { isUuid } from "@/lib/uuid";

export type RefreshResult =
  | RunNowResponse
  | { ok: false; status: 400 | 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

/** ambiguous 차단 문구(머리주석) — 화면 상태기의 문구와 한 쌍이다(두 곳이 같은 탈출구를 가리킨다). */
export const AMBIGUOUS_BLOCKED_ERROR = "누구인지 확인 전이라 갱신할 수 없습니다 — 먼저 이 프로필로 확정하거나, Semantic Scholar 아이디를 지정하거나, 다시 확인하세요";

export async function requestProfileRefresh(db: Db, authorId: string): Promise<RefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  if (row.identityCheckedAt == null) {
    return {
      ok: false, status: 409,
      error: "최초 검증 대기 — 정체성 검증(러너 저자 검증기 initial)이 끝난 뒤 갱신할 수 있습니다",
    };
  }
  if (row.identityVerdict === "ambiguous") {
    return { ok: false, status: 409, error: AMBIGUOUS_BLOCKED_ERROR };
  }
  // 플래그와 수동 요청이 한 트랜잭션: 플래그만 남으면 다음 정기 단위까지 기다리고, 요청만 남으면 검증기가
  // 깨어나도 대상 0건 게이트에 걸린다(§7 러너 문단) — 둘 다 "죽어 보이는 버튼"이다.
  const queued = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(authors.id, authorId));
    return requestJobRun(tx, "verify.author");
  });
  return runNowResponse(queued);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string; message?: string };

/**
 * 페이지 상태기 requested 단계의 "요청 취소"(§7) — 플래그만 내린다. 수동 요청 표지는 **건드리지
 * 않는다**(지우는 것은 1단위를 돈 데몬의 몫 — 깨어나 대상 0건이면 그냥 끝난다).
 */
export async function cancelProfileRefresh(db: Db, authorId: string): Promise<CancelRefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  const updated = await db
    .update(authors)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(authors.id, authorId))
    .returning({ id: authors.id });
  if (updated.length === 0) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  return { ok: true };
}
