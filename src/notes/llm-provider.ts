/**
 * LLM 공급자 명령 조립(공급자 이중화 설계 §4) — DB·프로세스 접근 없는 순수 함수. 러너(scripts/note-run.ts)가
 * 이 조립을 받아 execFileSync 한다. claude 쪽은 buildClaudeArgs 그대로(바이트 동일 — 기존 claude-args 테스트가 핀),
 * codex 쪽은 실측한 플래그 순서(전역 플래그 → exec) 그대로다. allowedTools의 "WebSearch"는 공급자 중립 어휘로 두고
 * 여기서 codex `--search`로 번역한다(검증기·ENRICH_ALLOWED_TOOLS 무변).
 */
import { CODEX_DEFAULT_MODEL, CODEX_MODELS, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { buildClaudeArgs, CLI_DEFAULT } from "./claude-args";
import { readFlag } from "./run-budget";

/** LLM 호출 1회의 상한(15분) — 러너 callProvider의 execFileSync timeout. 종전엔 폐지된 러너 가드
 *  모듈에 있었지만(좌초 창 산식의 재료였다) 그 가드가 advisory lock으로 대체되면서 남은 소비자는
 *  명령 실행 하나뿐이라, 명령을 조립하는 이 모듈로 옮긴다. 데몬의 종료 대기 상한이기도 하다(§7.6). */
export const CLAUDE_CALL_TIMEOUT_MS = 15 * 60_000;

/** codex exec는 도구를 끄고 텍스트만 받게 한다 — 프롬프트 접두로 한 번 더 못박는다(도구 비활성 플래그의 뒷면). */
export const CODEX_PROMPT_PREFIX =
  "텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만).";

// ── 허용 어휘 표(실행 구조 리뉴얼 §4 — 정책 검증·화면이 읽는 한 벌) ─────────────────────────
// 왜 여기인가: 이 값들은 곧 이 모듈이 조립하는 CLI 인자(`--model`·`--effort`·`-m`·`-c model_reasoning_effort=`)의
// 허용 범위다 — 명령을 만드는 곳과 "무엇을 넣어도 되는가"가 갈라지면 한쪽만 고쳐져 CLI가 거부하는 값이 저장된다.
// 종전엔 claude 모델이 정책 API에 인라인("sonnet"|"opus"), effort가 같은 파일 EFFORT_LEVELS, codex 모델이 스키마에
// 흩어져 있었다. codex 모델은 스키마가 원천(구 화면 옵션 테스트가 그 값을 핀)이라 재수출만 한다.

/** `claude -p --model <m>` 허용값. null(미전달) = CLI 기본(Opus). */
export const CLAUDE_MODELS = ["sonnet", "opus"] as const;
/** `claude -p --effort <e>` 허용값(claude --help 확인 — 구 정책 API EFFORT_LEVELS와 같은 값). null = 플래그 미전달. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/** codex `-m <model>` 허용값 — 스키마 화이트리스트 재수출(값 한 벌). null = CODEX_DEFAULT_MODEL. */
export { CODEX_MODELS };
/**
 * codex `-c model_reasoning_effort="<e>"` 허용값 — 실행 구조 리뉴얼 코디네이터 판정 R7(codex CLI 문서 어휘,
 * 실측 확정은 스펙 §7 운영 절차). ⚠ 공급자 이중화 설계(2026-09-17) §1·§3은 low|medium|high|xhigh|max(ultra 제외)를
 * 적었다 — 두 근거가 갈리는 값은 `minimal`(여기만)·`max`(설계 문서만)다. 실측이 뒤집으면 이 한 줄과
 * tests/notes/llm-provider.test.ts 한 줄만 고친다(검증·화면은 PROVIDER_VOCAB를 거쳐 따라온다).
 * claude와 상수를 따로 두는 이유: 두 CLI의 어휘는 각자 바뀐다 — 공유하면 한쪽 값이 다른 CLI로 샌다.
 */
export const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
/** 공급자 → 허용 모델·effort. 정책 검증(src/jobs/policy.ts)이 "그 공급자의 칸에 그 공급자의 값만"을 이 표로 판정한다. */
export const PROVIDER_VOCAB: Record<LlmProvider, { models: readonly string[]; efforts: readonly string[] }> = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};

export type ProviderCommand = {
  file: string;
  args: string[];
  prompt: string;
  /** 어느 공급자의 명령인가 — 러너가 응답을 **어떻게 읽을지**(claude 봉투 풀기) 정하는 값(§8.1).
   *  label 문자열을 파싱해 알아내지 않는다(라벨 형식이 바뀌면 조용히 틀린다). */
  provider: LlmProvider;
  /** 응답을 어디서 읽는가. codex는 stdout이 비면 `-o` 파일을 본다(실측 — 버전에 따라 한쪽만 찬다). */
  output: { via: "stdout" } | { via: "stdout-or-file"; path: string };
  label: string;
  env?: Record<string, string>;
};
export type ProviderOpts = {
  model: string | null;
  codexModel: string | null;
  effort: string | null;
  allowedTools?: readonly string[];
  cwd: string;
  outputFile: string;
  isWin: boolean;
  codexExecutable: string | null;
  env: NodeJS.ProcessEnv;
};

/** 폴백 상대. 공급자가 둘뿐이라는 사실을 한곳에만 둔다(러너의 폴백 래퍼가 이걸 쓴다). */
export function otherProvider(p: LlmProvider): LlmProvider {
  return p === "claude" ? "codex" : "claude";
}

/** 이력 기록용 라벨 — "어느 공급자의 어느 모델이 이 응답을 만들었나". null 모델은 각 CLI의 기본 센티널. */
export function providerLabel(
  provider: LlmProvider,
  o: { model: string | null; codexModel: string | null },
): string {
  return provider === "claude"
    ? `claude:${o.model ?? CLI_DEFAULT}`
    : `codex:${o.codexModel ?? CODEX_DEFAULT_MODEL}`;
}

export function buildProviderCommand(
  provider: LlmProvider,
  prompt: string,
  o: ProviderOpts,
): ProviderCommand {
  const label = providerLabel(provider, o);
  if (provider === "claude") {
    return {
      provider,
      file: o.isWin ? "claude.cmd" : "claude",
      args: buildClaudeArgs(o.model, o.effort, { allowedTools: o.allowedTools }),
      prompt,
      output: { via: "stdout" },
      label,
    };
  }
  if (!o.codexExecutable)
    throw new Error("codex CLI 없음 — PATH 또는 %LOCALAPPDATA%\\OpenAI\\Codex\\bin\\*\\codex.exe");
  // 전역 플래그(`--ask-for-approval`·`--search`)는 **`exec` 앞**에만 붙는다 — 뒤에 두면 codex가 거부한다(실측).
  const search = o.allowedTools?.includes("WebSearch") ? ["--search"] : [];
  // `-c key="value"`는 한 토큰이 아니라 `-c` + `key="value"` 두 토큰이다(값 안에 공백이 없어야 셸 경유에도 안전).
  const effort = o.effort ? ["-c", `model_reasoning_effort="${o.effort}"`] : [];
  const args = [
    "--ask-for-approval", "never", ...search, "exec", "-",
    "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
    "--sandbox", "read-only",
    "--disable", "browser_use", "--disable", "apps", "--disable", "computer_use", "--disable", "image_generation",
    "-C", o.cwd,
    "-m", o.codexModel ?? CODEX_DEFAULT_MODEL,
    ...effort,
    "-o", o.outputFile,
  ];
  // CODEX_HOME: 호출자 환경에 이미 있으면 그대로 존중하고(사용자 설정 위치), 없으면 홈 밑 기본값을 명시한다
  // — `--ephemeral`·`--ignore-user-config`와 달리 인증 파일은 여기서 읽히므로 비워 두면 로그인을 못 찾는다.
  const homeBase = o.env.USERPROFILE ?? o.env.HOME;
  const home = o.env.CODEX_HOME ?? (homeBase ? `${homeBase}\\.codex` : undefined);
  return {
    provider,
    file: o.codexExecutable,
    args,
    prompt: `${CODEX_PROMPT_PREFIX}\n\n${prompt}`,
    output: { via: "stdout-or-file", path: o.outputFile },
    label,
    env: home ? { CODEX_HOME: home } : undefined,
  };
}

/** 실행 파일 탐색(RealtimeEventWorld llm.py `_executable` 관례): PATH → Codex 데스크톱 번들(mtime 최신) → null. */
export function resolveCodexExecutable(d: {
  which: (n: string) => string | null;
  localAppData: string | undefined;
  glob: (dir: string) => { path: string; mtimeMs: number }[];
}): string | null {
  const onPath = d.which("codex") ?? d.which("codex.cmd");
  if (onPath) return onPath;
  if (!d.localAppData) return null;
  // 데스크톱 앱은 버전마다 bin\<ver>\codex.exe를 남긴다 — 가장 최근에 설치된 것을 고른다.
  const found = d.glob(`${d.localAppData}\\OpenAI\\Codex\\bin`).sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found[0]?.path ?? null;
}

/** 러너 CLI: `--provider claude|codex`(미지정 = 정책값) · `--no-fallback`(그 회차만 폴백 끔). */
export function readProviderFlags(
  argv: readonly string[],
): { provider: LlmProvider | null; noFallback: boolean } {
  const raw = readFlag(argv, "provider");
  if (raw != null && !(LLM_PROVIDERS as readonly string[]).includes(raw))
    throw new Error(`--provider 값이 잘못됐다: "${raw}" (${LLM_PROVIDERS.join("|")})`);
  return { provider: raw as LlmProvider | null, noFallback: argv.includes("--no-fallback") };
}
