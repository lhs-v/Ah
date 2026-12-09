/**
 * POST /api/jobs/policy 본체 — 전역 LLM 정책(llm_policy 한 행) 부분 갱신(실행 구조 리뉴얼 §4·§6 · Task 8).
 * 검증 어휘(공급자·모델·effort·창·일일 총량)는 src/jobs/policy.ts validateLlmPolicyPatch 한 벌이다(Task 2) — 여기서
 * 다시 적지 않는다. route는 import만으로 Next 런타임을 끌고 오는 파일이라 테스트가 못 닿는다(구 notes/policy
 * logic 분리와 같은 이유). 저장 성공 뒤 데몬을 `tick`으로 깨운다(재리뷰 N2②): 데몬은 판정마다 정책을 다시 읽지만,
 * 비싼 셈 잡의 hasWork 캐시(state.ts workCacheFresh)는 신호가 있어야 다시 센다 — 창·켜짐·상한을 바꾼 결과가 다음
 * 안전망이 아니라 곧바로 판정에 닿게. 신호 실패는 삼키고 로그만(저장은 이미 끝났다 — resume 라우트와 같은 규율).
 * 정지 해제는 이 경로가 아니다(POST /api/jobs/resume 한 길 — 저장 폼이 정지를 조용히 풀지 않게).
 */
import type { Db } from "@/db/client";
import { llmFallbackProviderError, loadLlmPolicy, saveLlmPolicy, validateLlmPolicyPatch, type LlmPolicy } from "@/jobs/policy";
import { formatSignal } from "@/jobs/signals";
import { notifyNoteRunner } from "@/notes/notify";
import type { RequestJobRunDeps } from "@/jobs/manual-request";
import type { ApiFail } from "../shared";

/** 저장 뒤 데몬 깨우기(`tick`) — 실패는 삼킨다(저장은 끝났고, 늦어도 30초 안전망·60분 틱이 판정한다). 두 정책 라우트 공용. */
export async function wakeDaemonAfterPolicySave(db: Db, deps: Pick<RequestJobRunDeps, "notify">, what: string): Promise<void> {
  try {
    await (deps.notify ?? notifyNoteRunner)(db, formatSignal({ kind: "tick" }));
  } catch (e) {
    console.error(`[jobs] ${what} 저장 뒤 tick NOTIFY 실패(저장은 끝났다)`, e);
  }
}

export async function applyLlmPolicyBody(
  db: Db, body: unknown, deps: Pick<RequestJobRunDeps, "notify"> = {},
): Promise<{ ok: true; policy: LlmPolicy } | ApiFail> {
  const r = validateLlmPolicyPatch(body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  const conflict = await llmFallbackProviderError(db, r.patch);
  if (conflict) return { ok: false, status: 400, error: conflict };
  await saveLlmPolicy(db, r.patch);
  await wakeDaemonAfterPolicySave(db, deps, "전역 정책");
  // 저장 함수의 반환 형상에 기대지 않고 다시 읽는다 — 응답이 곧 다음 GET과 같은 행이어야 화면이 흔들리지 않는다.
  return { ok: true, policy: await loadLlmPolicy(db) };
}
