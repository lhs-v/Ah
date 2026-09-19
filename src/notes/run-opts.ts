/**
 * T9 §7.7 — 한 논문을 도는 동안 고정되는 LLM 설정 스냅샷. `scripts/note-run.ts`에 살던 `RunOpts`
 * 타입을 여기로 옮겨(러너는 import만) 정책 → 스냅샷 변환을 테스트 가능한 자리에 둔다.
 *
 * 왜 논문 단위인가: 데몬은 며칠을 사는 프로세스라 "회차 초 1회"로 읽으면 /status에서 모델을 바꿔도
 * 재시작 전엔 안 먹는다. 반대로 **호출 단위**로 읽으면 한 논문의 note와 suggest가 서로 다른 모델로
 * 만들어질 수 있어 노트 provenance(어느 CLI의 어느 모델이 이 노트를 썼나)가 거짓이 된다.
 */
import type { LlmProvider } from "@/db/schema";
import type { NoteRunPolicy } from "./run-policy";

export type RunOpts = {
  provider: LlmProvider;
  fallback: boolean;
  model: string | null;      // claude 전용(null = CLI 기본 Opus)
  codexModel: string | null; // codex 전용(null = CODEX_DEFAULT_MODEL)
  effort: string | null;     // 두 공급자 공용(null = 플래그 미전달)
};

export function runOptsFromPolicy(p: NoteRunPolicy): RunOpts {
  return { provider: p.provider, fallback: p.fallback, model: p.model, codexModel: p.codexModel, effort: p.effort };
}
