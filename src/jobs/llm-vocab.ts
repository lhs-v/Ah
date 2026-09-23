/**
 * LLM 공급자별 허용 어휘 표(실행 구조 리뉴얼 §4 — 정책 검증·화면이 읽는 한 벌) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기(src/jobs, import 0)인가 — src/jobs/ids.ts 관례와 같다:
 *   - 이 값들은 src/notes/llm-provider.ts가 조립하는 CLI 인자(`--model`·`--effort`·`-m`·`-c model_reasoning_effort=`)의
 *     허용 범위다. 그런데 llm-provider.ts는 claude-args·run-budget을 끌고 와 "use client" 화면이 옵션 목록 하나
 *     얻으려고 import할 수 없다. 그래서 값은 여기 두고 llm-provider.ts는 재수출만 한다(명령 조립과 허용 범위가
 *     한 벌이라는 사실은 유지 — 값의 원천이 하나다).
 *   - codex 모델 화이트리스트의 리터럴도 여기로 옮겼다(종전 원천은 schema.ts). schema.ts는 이 파일에서 import해
 *     재수출한다 — drizzle-kit은 schema.ts를 따라 이 파일도 번들해 읽는데 경로 별칭(`@/`)을 풀지 못하므로 여기엔
 *     import가 하나도 없어야 한다(tests/jobs/registry-meta.test.ts "클라 번들 규율"이 핀).
 *   - 클라 번들 트립와이어(registry-meta.test.ts) 허용 목록에 이 파일을 올린다 — 화면 컴포넌트가 직접 import 가능.
 * 종전엔 claude 모델이 정책 API에 인라인("sonnet"|"opus"), effort가 같은 파일 EFFORT_LEVELS, codex 모델이 스키마에
 * 흩어져 있었다.
 */

/** `claude -p --model <m>` 허용값. null(미전달) = CLI 기본(Opus). */
export const CLAUDE_MODELS = ["sonnet", "opus"] as const;
/** `claude -p --effort <e>` 허용값(claude --help 확인 — 구 정책 API EFFORT_LEVELS와 같은 값). null = 플래그 미전달. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/** codex `-m <model>` 허용값(공급자 이중화 설계 §3) — 기본은 최상위 gpt-6-astra(schema.ts CODEX_DEFAULT_MODEL,
 *  사용자 결정: Opus 5급, 비용 무관). null = CODEX_DEFAULT_MODEL. schema.ts·llm-provider.ts는 이 배열을 재수출한다. */
export const CODEX_MODELS = ["gpt-6-astra", "gpt-5.6-sol", "gpt-5.5"] as const;
/**
 * codex `-c model_reasoning_effort="<e>"` 허용값 — 실행 구조 리뉴얼 코디네이터 판정 R7(codex CLI 문서 어휘,
 * 실측 확정은 스펙 §7 운영 절차). ⚠ 공급자 이중화 설계(2026-09-17) §1·§3은 low|medium|high|xhigh|max(ultra 제외)를
 * 적었다 — 두 근거가 갈리는 값은 `minimal`(여기만)·`max`(설계 문서만)다. 실측이 뒤집으면 이 한 줄과
 * tests/notes/llm-provider.test.ts 한 줄만 고친다(검증·화면은 PROVIDER_VOCAB를 거쳐 따라온다).
 * claude와 상수를 따로 두는 이유: 두 CLI의 어휘는 각자 바뀐다 — 공유하면 한쪽 값이 다른 CLI로 샌다.
 */
export const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
/**
 * 공급자 → 허용 모델·effort. 정책 검증·유효 정책 해석(src/jobs/policy.ts)이 "그 공급자의 칸에 그 공급자의 값만"을
 * 이 표로 판정한다. 키는 schema.ts LLM_PROVIDERS와 같아야 한다 — import 0 규율 때문에 타입을 리터럴로 적고,
 * 키 일치는 tests/notes/llm-provider.test.ts가 핀한다(LlmProvider가 늘면 tsc가 PROVIDER_VOCAB[p] 인덱싱에서 잡는다).
 */
export const PROVIDER_VOCAB: Record<"claude" | "codex", { models: readonly string[]; efforts: readonly string[] }> = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};
