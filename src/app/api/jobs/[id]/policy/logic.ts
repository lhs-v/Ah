/**
 * POST /api/jobs/[id]/policy 본체 — 잡별 정책(job_policy upsert: 켜짐·시간당 상한·주기·"다르게" 덮어쓰기 — 주 묶음과 폴백 묶음).
 * 순서: 잡 id(404) → 본문 검증(400) → 주와 같은 폴백 공급자(400) → 저장 → 데몬 깨우기(`tick` — 실패는 삼킨다, 재리뷰 N2②) → 유효 정책 재로드.
 *
 * 404를 검증기보다 먼저 가르는 이유: Task 2 validateJobPolicyPatch(jobId, body)도 모르는 잡을 거절하지만 그 답은
 * 400이다 — 경로의 자원이 없는 것(404)과 본문이 틀린 것(400)을 화면이 갈라 말하게 한다. 모드에 안 맞는 칸
 * (주기 잡 perHour · 즉시·배치 잡 intervalDays)·공급자 안 쓰는 잡의 덮어쓰기는 검증기가 거절한다 — 여기서
 * 다시 적지 않는다(검증 어휘 한 벌).
 */
import type { Db } from "@/db/client";
import { isJobId } from "@/jobs/ids";
import {
  jobFallbackProviderError, loadJobPolicies, saveJobPolicy, validateJobPolicyPatch, type EffectiveJobPolicy,
} from "@/jobs/policy";
import type { RequestJobRunDeps } from "@/jobs/manual-request";
import { unknownJob, type ApiFail } from "../../shared";
import { wakeDaemonAfterPolicySave } from "../../policy/logic";

export async function applyJobPolicyBody(
  db: Db, rawId: string, body: unknown, deps: Pick<RequestJobRunDeps, "notify"> = {},
): Promise<{ ok: true; policy: EffectiveJobPolicy } | ApiFail> {
  if (!isJobId(rawId)) return unknownJob(rawId);
  const r = validateJobPolicyPatch(rawId, body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  const clash = await jobFallbackProviderError(db, rawId, r.patch);
  if (clash) return { ok: false, status: 400, error: clash };
  await saveJobPolicy(db, rawId, r.patch);
  await wakeDaemonAfterPolicySave(db, deps, `잡 정책(${rawId})`);
  // 유효 정책(상속 해석 뒤)을 돌려준다 — 화면의 "다르게" 칸이 저장 결과를 그대로 그린다.
  return { ok: true, policy: (await loadJobPolicies(db))[rawId] };
}
