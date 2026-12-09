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
export const LLM_PROVIDERS = ["claude", "codex", "agy"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/** 전역 주 공급자로 고를 수 있는 공급자 — claude · codex뿐이다(호출 종류 설계 §13.2 · 사용자 2026-12-09 "모든 작업을 주작업자를 agy로 두자는 것이 아니라").
 *  agy(Antigravity CLI — 사용자 개인 구글 계정의 Gemini 한도)는 종류 칸 · 잡 칸 · 추천표의 주 공급자로만 온다. 그래서 llm_policy에는 agy 모델 칸이 없다. */
export const GLOBAL_PROVIDERS = ["claude", "codex"] as const;
export type GlobalProvider = (typeof GLOBAL_PROVIDERS)[number];
export function isGlobalProvider(v: unknown): v is GlobalProvider {
  return typeof v === "string" && (GLOBAL_PROVIDERS as readonly string[]).includes(v);
}

/** 공급자 가드 한 벌 — 문자열이 아니거나 어휘 밖이면 false(검증·신호 파싱·기록 정규화가 모두 이것을 부른다). */
export function isLlmProvider(v: unknown): v is LlmProvider {
  return typeof v === "string" && (LLM_PROVIDERS as readonly string[]).includes(v);
}

/** 기본 폴백 상대 — 사람이 폴백 공급자를 따로 두지 않았을 때 주 공급자를 받는 쪽(최종 리뷰 m8 — 종전엔 notes/llm-provider.ts와 화면 labels.ts
 *  otherOf 두 벌). claude ↔ codex는 서로이고, agy는 codex다(호출 종류 설계 §13.2 — 앞 시험에서 견준 짝 · 전역이 claude여도 같다).
 *  정책 해석(policy.ts resolveJobPolicy · resolveCallPolicy의 폴백 공급자)·화면(/status/jobs 폴백 칸)이 이것을 부른다. */
export function otherProvider(p: GlobalProvider): GlobalProvider;
export function otherProvider(p: LlmProvider): LlmProvider;
export function otherProvider(p: LlmProvider): LlmProvider {
  return p === "codex" ? "claude" : "codex";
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
 * agy `--model <모델>-<effort>` 허용값(호출 종류 설계 §13.2) — `agy models`(2026-12-09 · 1.5.27)의 `gemini-4-<모델>-<effort>` 꼴을 모델과 effort로 나눠 둔다.
 * 모델은 **큰 것부터**다(neon > hydrogen — 2026-12-04~08 비교에서 hydrogen이 빠르고 싼 쪽). carbon은 절 보강에서만 재 보았고 맞지 않아 넣지 않는다.
 * agy 안의 Claude · GPT 모델은 한도 묶음이 따로이고 아주 작아(21번에 5시간 창이 빈다) 넣지 않는다.
 */
export const AGY_MODELS = ["gemini-4-neon", "gemini-4-hydrogen"] as const;
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh"] as const;
/** agy 칸이 비었을 때 넘기는 값 — agy에는 전역 칸이 없다(GLOBAL_PROVIDERS). 모델 이름에 effort가 붙어야 해서 effort도 늘 채운다. 가장 큰 모델이다. */
export const AGY_DEFAULT_MODEL = "gemini-4-neon";
export const AGY_DEFAULT_EFFORT = "medium";
/**
 * 공급자 → 허용 모델·effort. 정책 검증·유효 정책 해석(src/jobs/policy.ts)이 "그 공급자의 칸에 그 공급자의 값만"을
 * 이 표로 판정한다. 키는 같은 파일 LLM_PROVIDERS다(Record<LlmProvider> — 공급자가 늘면 tsc가 이 표에서 잡는다).
 */
export const PROVIDER_VOCAB: Record<LlmProvider, { models: readonly string[]; efforts: readonly string[] }> = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
  agy: { models: AGY_MODELS, efforts: AGY_EFFORTS },
};

/**
 * claude 모델의 크기 순서 — **큰 것부터**. CLAUDE_MODELS는 화면 선택지 순서(sonnet이 먼저)라 크기 순서가 아니어서 따로 둔다 — 그 배열을 뒤집지 않는다.
 */
export const CLAUDE_MODELS_LARGEST_FIRST = ["opus", "sonnet"] as const;
/**
 * 공급자 → 모델 크기 순서(**큰 것부터**) — "큰 모델로 다시"가 작은 모델에게 묻지 않게 하는 비교의 근거다(src/jobs/policy.ts escalationFor · 2026-12-06 최종 검토).
 * codex는 CODEX_MODELS 자체가 큰 것부터다(6.2-astra · 6.2-sol · 6.1-terra · 6-luna — 위 근거 주석). 어휘에 모델을 더할 때는 여기에도 자리를 정한다
 * (tests/notes/llm-provider.test.ts가 어휘와 이 순서가 같은 모델 집합인지 핀한다). 배열의 첫 값이 그 공급자의 가장 큰 모델이다.
 */
export const MODELS_LARGEST_FIRST: Record<LlmProvider, readonly string[]> = {
  claude: CLAUDE_MODELS_LARGEST_FIRST,
  codex: CODEX_MODELS,
  agy: AGY_MODELS,
};

/**
 * 같은 공급자의 모델 `a`가 `b`보다 **엄밀히** 큰가. 같은 모델이거나 크기 순서에 없는 이름이 하나라도 있으면 false —
 * 크기를 모르면 더 크다고 말하지 않는다(어휘 밖 값이 "큰 모델"이 되어 호출로 나가지 않게).
 */
export function isLargerModel(provider: LlmProvider, a: string, b: string): boolean {
  const order = MODELS_LARGEST_FIRST[provider];
  const ia = order.indexOf(a);
  const ib = order.indexOf(b);
  return ia >= 0 && ib >= 0 && ia < ib;
}
