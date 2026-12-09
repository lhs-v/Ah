/**
 * LLM 공급자 명령 조립(공급자 이중화 설계 §4) — DB·프로세스 접근 없는 순수 함수. 러너(scripts/note-run.ts)가
 * 이 조립을 받아 execFileSync 한다. claude 쪽은 buildClaudeArgs 그대로(바이트 동일 — 기존 claude-args 테스트가 핀),
 * codex 쪽은 실측한 플래그 순서(전역 플래그 → exec → `--json`) 그대로다. allowedTools의 "WebSearch"는 공급자 중립 어휘로 두고
 * 여기서 codex `--search`로 번역한다(검증기·ENRICH_ALLOWED_TOOLS 무변).
 */
import { CODEX_DEFAULT_MODEL, type LlmProvider } from "@/db/schema";
import { AGY_DEFAULT_EFFORT, AGY_DEFAULT_MODEL } from "@/jobs/llm-vocab";
import { buildClaudeArgs, CLI_DEFAULT } from "./claude-args";
import { codexHome } from "./codex-home";

/** LLM 호출 1회의 상한(15분) — 러너 callProvider의 execFileSync timeout. 종전엔 폐지된 러너 가드
 *  모듈에 있었지만(좌초 창 산식의 재료였다) 그 가드가 advisory lock으로 대체되면서 남은 소비자는
 *  명령 실행 하나뿐이라, 명령을 조립하는 이 모듈로 옮긴다. 데몬의 종료 대기 상한이기도 하다(§7.6). */
export const CLAUDE_CALL_TIMEOUT_MS = 15 * 60_000;

/** codex exec는 도구를 끄고 텍스트만 받게 한다 — 프롬프트 접두로 한 번 더 못박는다(도구 비활성 플래그의 뒷면). */
export const CODEX_PROMPT_PREFIX =
  "텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만).";

// ── 허용 어휘 표(실행 구조 리뉴얼 §4) — 값의 원천은 src/jobs/llm-vocab.ts(순수 모듈, import 0) ────────────
// 이 값들은 이 모듈이 조립하는 CLI 인자의 허용 범위다. 명령 조립과 허용 범위가 한 벌이라는 사실은 유지하되,
// "use client" 화면이 이 모듈(claude-args 동반) 없이 읽도록 값은 llm-vocab.ts에 두고 여기선 재수출만 한다
// (실행 구조 리뉴얼 T2 수정 1 — ids.ts 관례).
export { CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS, AGY_MODELS, AGY_EFFORTS, PROVIDER_VOCAB } from "@/jobs/llm-vocab";

export type ProviderCommand = {
  file: string;
  args: string[];
  prompt: string;
  /** 어느 공급자의 명령인가 — 러너가 응답을 **어떻게 읽을지**(claude 봉투 풀기) 정하는 값(§8.1).
   *  label 문자열을 파싱해 알아내지 않는다(라벨 형식이 바뀌면 조용히 틀린다). */
  provider: LlmProvider;
  /** 응답을 어디서 읽는가(llm-exec execCommand가 이 값으로 정한다). claude = stdout의 봉투(`--output-format json` — 본문 · 사용량 · 답한 모델이 한 봉투에 있다).
   *  codex = **답은 늘 `-o` 파일**이고 stdout은 `--json` 사건 줄(사용량 · 웹 검색 · 오류)이다 — 파일이 비었을 때만 사건 줄의 마지막 agent_message를 답으로 쓴다(호출 종류 설계 §8). */
  output:
    | { via: "stdout" }
    | { via: "file-with-events"; path: string }
    /** agy(호출 종류 설계 §13.5) — 답은 stdout의 JSON 봉투. 답이 없으면 quota 명령(`agy usage --json`)으로 한도를 가르고, 끝나면 clean 명령 + 대화 id로 그 대화만 지운다.
     *  두 명령을 여기 싣는 까닭: 실행(llm-exec)이 같은 실행 파일을 쓰고, 시험이 가짜 CLI로 바꿔 끼운다. */
    | { via: "agy-json"; quota: { file: string; args: string[] }; clean: { file: string; args: string[] } };
  label: string;
  env?: Record<string, string>;
  /** 어디서 띄우는가(실행 llm-exec execFileSync cwd · codex는 -C로도 받는다). 2026-12-04부터 저장소 밖 빈 작업 폴더 —
   *  저장소 폴더에서 띄우면 codex는 AGENTS.md를, claude는 CLAUDE.md·저장소 설정을 매번 싣는다. */
  cwd: string;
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
  /** 설치된 codex가 아는 기능 이름(`codex features list`). null·없음 = 모름 → CODEX_DISABLED_FEATURES를 전부 넘긴다. */
  codexFeatures?: ReadonlySet<string> | null;
  /** agy 칸의 모델(agy 전용 — 한 칸 값이 다른 CLI로 새지 않게 따로 둔다). null = AGY_DEFAULT_MODEL. */
  agyModel?: string | null;
  /** agy 실행 파일(resolveAgyExecutable). null·없음 = 설치되지 않음 → agy 명령은 조립하지 않는다(throw — 호출 조립이 폴백만 부른다). */
  agyExecutable?: string | null;
  /** claude 잡 호출 설정 파일(훅 끔 — CLAUDE_JOB_SETTINGS). null·없음 = --settings를 넘기지 않는다. */
  claudeSettingsFile?: string | null;
};

/**
 * codex에서 잡이 쓰지 않는 기능 — 켜 두면 그 도구 설명·지시문이 호출마다 실린다. 앞의 넷은 종전부터, 뒤의 다섯은 2026-12-04
 * 실측으로 더했다(빈 작업 폴더 한 줄 질문 17,087 → 14,560 토큰: shell_tool −640 · view_image −146 · goals −616 · plugins −1,038 ·
 * sleep_tool −87). 꺼도 그대로인 것(unified_exec·multi_agent·skill_search·tool_suggest·hooks 등)은 넣지 않는다. code_mode_host는
 * 끄면 응답에 오류 항목이 생겨 넣지 않는다. 웹 검색(--search)은 이 목록과 무관하게 그대로 된다(실측).
 * ⚠ 설치된 codex가 모르는 이름을 넘기면 "Unknown feature flag"로 호출이 통째로 실패한다(실측) — 그래서 아는 이름만 넘긴다(codexFeatures).
 */
export const CODEX_DISABLED_FEATURES = [
  "browser_use", "apps", "computer_use", "image_generation",
  "shell_tool", "view_image", "goals", "plugins", "sleep_tool",
] as const;

/** 이력 기록용 라벨 — "어느 공급자의 어느 모델이 이 응답을 만들었나". null 모델은 각 CLI의 기본 센티널. */
export function providerLabel(
  provider: LlmProvider,
  o: { model: string | null; codexModel: string | null; agyModel?: string | null },
): string {
  if (provider === "claude") return `claude:${o.model ?? CLI_DEFAULT}`;
  if (provider === "agy") return `agy:${o.agyModel ?? AGY_DEFAULT_MODEL}`;
  return `codex:${o.codexModel ?? CODEX_DEFAULT_MODEL}`;
}

/** agy 프롬프트 상한(바이트) — 인자로 넘기므로(표준 입력을 읽지 않는다) macOS ARG_MAX 1MB(환경 변수 포함)에 닿기 전에 멈춘다(호출 종류 설계 §13.5). 넘으면 폴백이 받는다. */
export const AGY_MAX_PROMPT_BYTES = 512 * 1024;

export function buildProviderCommand(
  provider: LlmProvider,
  prompt: string,
  o: ProviderOpts,
): ProviderCommand {
  const label = providerLabel(provider, o);
  if (provider === "agy") {
    // Windows는 셸 경유로 인자를 한 줄로 잇는다(llm-exec execPlan) — 인자로 넘기는 프롬프트(논문 글)의 셸 문자가 명령이 될 수 있어 부르지 않는다(2026-12-09 검토).
    if (o.isWin) throw new Error("agy는 Windows에서 부르지 않는다(프롬프트를 셸 인자로 넘기게 된다) — 폴백 공급자만");
    if (!o.agyExecutable) throw new Error("agy CLI 없음 — PATH 또는 ~/.local/bin/agy(Antigravity CLI 설치 · 로그인 필요)");
    const body = `${CODEX_PROMPT_PREFIX}\n\n${prompt}`;
    if (Buffer.byteLength(body, "utf8") > AGY_MAX_PROMPT_BYTES) {
      throw new Error(`agy 프롬프트가 길어 인자로 넘기지 않는다(${Buffer.byteLength(body, "utf8")}바이트 > ${AGY_MAX_PROMPT_BYTES})`);
    }
    const file = o.agyExecutable;
    return {
      provider,
      file,
      // 도구를 플래그로 끌 수 없다 — 앞머리(CODEX_PROMPT_PREFIX)가 "웹 검색은 허용될 때만"이라고 말한다. --sandbox는 터미널을 제한한다.
      args: [
        "--print", body, "--model", `${o.agyModel ?? AGY_DEFAULT_MODEL}-${o.effort ?? AGY_DEFAULT_EFFORT}`,
        // agy 자체 시간 제한은 실행 상한(CLAUDE_CALL_TIMEOUT_MS)보다 1분 짧게 — Node가 먼저 끊으면 봉투(대화 id)를 못 받아 그 대화를 못 지운다.
        "--output-format", "json", "--sandbox", "--disable-slash-commands", "--print-timeout", `${CLAUDE_CALL_TIMEOUT_MS / 1000 - 60}s`,
      ],
      prompt: "", // 표준 입력은 읽지 않는다(2026-12-09 확인 — `-`를 글자 그대로 받았다)
      output: { via: "agy-json", quota: { file, args: ["usage", "--json"] }, clean: { file, args: ["conversations", "clean", "-y"] } },
      label,
      cwd: o.cwd,
    };
  }
  if (provider === "claude") {
    return {
      provider,
      file: o.isWin ? "claude.cmd" : "claude",
      args: buildClaudeArgs(o.model, o.effort, { allowedTools: o.allowedTools, settingsFile: o.claudeSettingsFile ?? null }),
      prompt,
      output: { via: "stdout" },
      label,
      cwd: o.cwd,
    };
  }
  if (!o.codexExecutable)
    throw new Error(o.isWin
      ? "codex CLI 없음 — PATH 또는 %LOCALAPPDATA%\\OpenAI\\Codex\\bin\\*\\codex.exe"
      : "codex CLI 없음 — PATH에 codex가 없다(설치·로그인 필요)");
  // 전역 플래그(`--ask-for-approval`·`--search`)는 **`exec` 앞**에만 붙는다 — 뒤에 두면 codex가 거부한다(실측).
  const search = o.allowedTools?.includes("WebSearch") ? ["--search"] : [];
  // `-c key="value"`는 한 토큰이 아니라 `-c` + `key="value"` 두 토큰이다(값 안에 공백이 없어야 셸 경유에도 안전).
  const effort = o.effort ? ["-c", `model_reasoning_effort="${o.effort}"`] : [];
  // `--json`은 stdout을 사건 줄로 바꾼다 — 토큰 · 웹 검색 수를 거기서 센다(jobs/call-usage.ts parseCodexEvents · 호출 종류 설계 §8). 답은 그대로 `-o` 파일에서 받는다.
  // `exec`의 하위 플래그라 전역 플래그와 달리 `exec` 바로 뒤에 둔다(시험 실행기 tools/run.cjs가 같은 자리로 쟀다).
  const args = [
    "--ask-for-approval", "never", ...search, "exec", "--json", "-",
    "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
    "--sandbox", "read-only",
    ...CODEX_DISABLED_FEATURES.filter((f) => o.codexFeatures == null || o.codexFeatures.has(f)).flatMap((f) => ["--disable", f]),
    "-C", o.cwd,
    "-m", o.codexModel ?? CODEX_DEFAULT_MODEL,
    ...effort,
    "-o", o.outputFile,
  ];
  // CODEX_HOME: 호출자 환경에 이미 있으면 그대로 존중하고, 없으면 홈 밑 기본값을 명시한다 — 계산은 codex-home.ts 한 자리(모델 목록 읽기와 같다).
  // `--ephemeral`·`--ignore-user-config`와 달리 인증 파일은 여기서 읽히므로 비워 두면 로그인을 못 찾는다.
  const home = codexHome(o.env, o.isWin ? "win32" : "posix");
  return {
    provider,
    file: o.codexExecutable,
    args,
    prompt: `${CODEX_PROMPT_PREFIX}\n\n${prompt}`,
    output: { via: "file-with-events", path: o.outputFile },
    label,
    env: home ? { CODEX_HOME: home } : undefined,
    cwd: o.cwd,
  };
}

/** agy 실행 파일 탐색: PATH → 홈 밑 `.local/bin/agy`(설치 스크립트의 기본 자리 — launchd 데몬의 PATH에는 없을 수 있다) → null(설치되지 않음). */
export function resolveAgyExecutable(d: { which: (n: string) => string | null; home: string | undefined; exists: (p: string) => boolean }): string | null {
  const onPath = d.which("agy");
  if (onPath) return onPath;
  if (!d.home) return null;
  const local = `${d.home}/.local/bin/agy`;
  return d.exists(local) ? local : null;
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

/** 기억해 둔 codex 경로가 더는 없다(2026-11-01 운영 사고): Codex 데스크톱 앱(알파 채널)은 하루에도 몇 번 갱신하며 `bin\<해시>\`를
 *  갈아 치운다 — 데몬이 프로세스 수명 동안 처음 찾은 경로를 그대로 쓰면 그 폴더가 사라진 뒤 모든 LLM 잡이
 *  "codex.exe · exit 1 — The system cannot find the path specified."로 죽는다. 호출 전에 존재를 확인해 사라졌으면 다시 찾는다. */
export function codexExecutableStale(memo: string | null | undefined, exists: (p: string) => boolean): boolean {
  return typeof memo === "string" && !exists(memo);
}

/** 실행 실패 메시지가 "경로가 없다" 꼴인가 — 이 꼴이면 기억한 경로를 버려 다음 호출이 다시 찾게 한다(cmd.exe 한국어·영어, Node ENOENT). */
export const CODEX_PATH_LOST_RE = /cannot find the path specified|not recognized as an internal or external command|지정된 경로를 찾을 수 없습니다|ENOENT/i;
export function codexPathLost(message: string): boolean {
  return CODEX_PATH_LOST_RE.test(message);
}

