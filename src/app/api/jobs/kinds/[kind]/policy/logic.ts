/**
 * POST /api/jobs/kinds/[kind]/policy 본체 — 호출 종류별 정책(llm_kind_policy upsert: 주 묶음 · 폴백 묶음 "다르게" 덮어쓰기. 호출 종류 설계 §5).
 * 순서: 종류 id(404) → 본문 검증(400) → 주와 같은 폴백 공급자(400) → 저장 → 데몬 깨우기(`tick` — 실패는 삼킨다) → 유효 호출 정책 재로드.
 *
 * 404를 검증기보다 먼저 가르는 이유는 잡 정책 라우트와 같다: 경로의 자원이 없는 것(404)과 본문이 틀린 것(400)을 화면이 갈라 말하게 한다.
 * 검증 어휘(묶음 규칙 · 공급자별 모델·effort)는 src/jobs/policy.ts 한 벌이다 — 잡 정책 라우트와 같은 검사를 지나므로 여기서 다시 적지 않는다.
 * 돌려주는 값은 상속을 푼 뒤의 호출 정책(EffectiveCallPolicy)이다 — 화면의 "다르게" 칸이 저장 결과를 그대로 그린다.
 */
import type { Db } from "@/db/client";
import { isCallKindId } from "@/jobs/call-kind-ids";
import {
  kindFallbackProviderError, loadCallPolicies, saveKindPolicy, validateKindPolicyPatch, type EffectiveCallPolicy,
} from "@/jobs/policy";
import type { RequestJobRunDeps } from "@/jobs/manual-request";
import { unknownCallKind, type ApiFail } from "../../../shared";
import { wakeDaemonAfterPolicySave } from "../../../policy/logic";

export async function applyKindPolicyBody(
  db: Db, rawKind: string, body: unknown, deps: Pick<RequestJobRunDeps, "notify"> = {},
): Promise<{ ok: true; policy: EffectiveCallPolicy } | ApiFail> {
  if (!isCallKindId(rawKind)) return unknownCallKind(rawKind);
  const r = validateKindPolicyPatch(rawKind, body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  const clash = await kindFallbackProviderError(db, rawKind, r.patch);
  if (clash) return { ok: false, status: 400, error: clash };
  await saveKindPolicy(db, rawKind, r.patch);
  await wakeDaemonAfterPolicySave(db, deps, `종류 정책(${rawKind})`);
  return { ok: true, policy: (await loadCallPolicies(db))[rawKind] };
}
