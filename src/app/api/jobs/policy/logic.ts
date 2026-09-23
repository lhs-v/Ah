/**
 * POST /api/jobs/policy 본체 — 전역 LLM 정책(llm_policy 한 행) 부분 갱신(실행 구조 리뉴얼 §4·§6 · Task 8).
 * 검증 어휘(공급자·모델·effort·창·일일 총량)는 src/jobs/policy.ts validateLlmPolicyPatch 한 벌이다(Task 2) — 여기서
 * 다시 적지 않는다. route는 import만으로 Next 런타임을 끌고 오는 파일이라 테스트가 못 닿는다(구 notes/policy
 * logic 분리와 같은 이유). 정책 변경은 데몬을 깨우지 않는다 — 데몬은 판정마다 정책을 다시 읽는다.
 * 정지 해제는 이 경로가 아니다(POST /api/jobs/resume 한 길 — 저장 폼이 정지를 조용히 풀지 않게).
 */
import type { Db } from "@/db/client";
import { loadLlmPolicy, saveLlmPolicy, validateLlmPolicyPatch, type LlmPolicy } from "@/jobs/policy";
import type { ApiFail } from "../shared";

export async function applyLlmPolicyBody(db: Db, body: unknown): Promise<{ ok: true; policy: LlmPolicy } | ApiFail> {
  const r = validateLlmPolicyPatch(body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  await saveLlmPolicy(db, r.patch);
  // 저장 함수의 반환 형상에 기대지 않고 다시 읽는다 — 응답이 곧 다음 GET과 같은 행이어야 화면이 흔들리지 않는다.
  return { ok: true, policy: await loadLlmPolicy(db) };
}
