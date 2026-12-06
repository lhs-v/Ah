/**
 * LLM 공급자별 허용 어휘 표(실행 구조 리뉴얼 §4 — 정책 검증·화면이 읽는 한 벌) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기(src/jobs, import 0)인가 — src/jobs/ids.ts 관례와 같다:
 *   - 이 값들은 src/notes/llm-provider.ts가 조립하는 CLI 인자(`--model`·`--effort`·`-m`·`-c model_reasoning_effort=`)의
 *     허용 범위다. 그런데 llm-provider.ts는 claude-args를 끌고 와 "use client" 화면이 옵션 목록 하나
 *     얻으려고 import할 수 없다. 그래서 값은 여기 두고 llm-provider.ts는 재수출만 한다(명령 조립과 허용 범위가
 *     한 벌이라는 사실은 유지 — 값의 원천이 하나다).
 *   - codex 모델 화이트리스트의 리터럴도 여기로 옮겼다(종전 원천은 schema.ts). schema.ts는 이 파일에서 import해
 *     재수출한다 — drizzle-kit은 schema.ts를 따라 이 파일도 번들해 읽는데 경로 별칭(`@/`)을 풀지 못하므로 여기엔
 *     import가 하나도 없어야 한다(tests/jobs/registry-meta.test.ts "클라 번들 규율"이 핀).
 *   - 클라 번들 트립와이어(registry-meta.test.ts) 허용 목록에 이 파일을 올린다 — 화면 컴포넌트가 직접 import 가능.
 * 종전엔 claude 모델이 정책 API에 인라인("sonnet"|"opus"), effort가 같은 파일 EFFORT_LEVELS, codex 모델이 스키마에
 * 흩어져 있었다.
 *   - 공급자 어휘 자체(LLM_PROVIDERS·LlmProvider)와 그 가드(isLlmProvider)도 여기 한 벌이다(최종 리뷰 m7 — 종전 원천은
 *     schema.ts, 가드는 정책·신호·재개 API·걸음·화면 조립에 includes 캐스트로 다섯 벌). schema.ts는 재수출한다.
 */

/** LLM 공급자 어휘(2026-09-17 이중화 설계 §3) — 값·타입 한 줄. 러너 명령 조립·정책 API·신호·화면이 이 원천을 쓴다
 *  (schema.ts가 재수출 — job_runs·llm_policy·job_policy·llm_kind_policy의 provider enum). */
export const LLM_PROVIDERS = ["claude", "codex"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** 공급자 가드 한 벌 — 문자열이 아니거나 어휘 밖이면 false(검증·신호 파싱·기록 정규화가 모두 이것을 부른다). */
export function isLlmProvider(v: unknown): v is LlmProvider {
  return typeof v === "string" && (LLM_PROVIDERS as readonly string[]).includes(v);
}

/** 폴백 상대. 공급자가 둘뿐이라는 사실을 한곳에만 둔다(최종 리뷰 m8 — 종전엔 notes/llm-provider.ts와 화면 labels.ts
 *  otherOf 두 벌). 정책 해석(policy.ts resolveJobPolicy의 fallbackProvider)·화면(/status/jobs 폴백 칸)이 이것을 부른다. */
export function otherProvider(p: LlmProvider): LlmProvider {
  return p === "claude" ? "codex" : "claude";
}

/** `claude -p --model <m>` 허용값. null(미전달) = CLI 기본(Opus). */
export const CLAUDE_MODELS = ["sonnet", "opus"] as const;
/** `claude -p --effort <e>` 허용값(claude --help 확인 — 구 정책 API EFFORT_LEVELS와 같은 값). null = 플래그 미전달. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/** codex `-m <model>` 허용값(공급자 이중화 설계 §3) — 기본은 현 세대 최상위(schema.ts CODEX_DEFAULT_MODEL).
 *  null = CODEX_DEFAULT_MODEL. schema.ts·llm-provider.ts는 이 배열을 재수출한다.
 *  근거는 codex CLI가 받아 둔 모델 목록(~/.codex/models_cache.json)의 현 세대만이다.
 *  - 11-15(사용자 "5.6은 옛날 버전"): 6-astra · 6.1-sol · 6.1-terra · 6-luna.
 *  - 11-26(사용자 "6.2로 올려주고"): 목록이 6-astra·6.1-sol을 "Previous generation"으로 적어 6.2 세대로 바꿨다 —
 *    최상위 6.2-astra · 주력 6.2-sol("Fast, go-to") · 6.1-terra · 빠르고 싼 6-luna. 옛 세대(6-sol·5.6-*)와 사라진 5.5는 그대로 뺀다.
 *  호출 종류마다 어느 모델이 충분한지는 정책(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸 — src/jobs/policy.ts · /status/jobs)이 정한다. 근거는 reports/llm-policy/. */
export const CODEX_MODELS = ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"] as const;
/**
 * codex `-c model_reasoning_effort="<e>"` 허용값 — 실행 구조 리뉴얼 코디네이터 판정 R7(codex CLI 문서 어휘,
 * 실측 확정은 스펙 §7 운영 절차). ⚠ 공급자 이중화 설계(2026-09-17) §1·§3은 low|medium|high|xhigh|max(ultra 제외)를
 * 적었다 — 두 근거가 갈리는 값은 `minimal`(여기만)·`max`(설계 문서만)다. 실측이 뒤집으면 이 한 줄과
 * tests/notes/llm-provider.test.ts 한 줄만 고친다(검증·화면은 PROVIDER_VOCAB를 거쳐 따라온다).
 * 11-15 실측(같은 모델 캐시의 supported_reasoning_levels): 허용 모델 넷이 모두 받는 값 = low~max. minimal은 어느 모델도
 * 받지 않아 뺐고, ultra는 gpt-6-luna가 받지 않아 넣지 않는다.
 * claude와 상수를 따로 두는 이유: 두 CLI의 어휘는 각자 바뀐다 — 공유하면 한쪽 값이 다른 CLI로 샌다.
 */
export const CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/**
 * 공급자 → 허용 모델·effort. 정책 검증·유효 정책 해석(src/jobs/policy.ts)이 "그 공급자의 칸에 그 공급자의 값만"을
 * 이 표로 판정한다. 키는 같은 파일 LLM_PROVIDERS다(Record<LlmProvider> — 공급자가 늘면 tsc가 이 표에서 잡는다).
 */
export const PROVIDER_VOCAB: Record<LlmProvider, { models: readonly string[]; efforts: readonly string[] }> = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};
