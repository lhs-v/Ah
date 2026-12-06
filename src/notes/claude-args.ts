/**
 * 노트 러너(scripts/note-run.ts)가 `claude -p`에 넘길 인자 조립 — DB·프로세스 접근 없는 순수 함수.
 * 실제 CLI 호출은 구독을 소모해 테스트할 수 없으므로, 조립만 여기로 분리해 단위 테스트한다
 * (src/jobs/scheduler.ts와 같은 방식 — 러너의 판단 조각을 src로 빼서 tests에서 import).
 *
 * model·effort가 null이면 그 플래그를 넘기지 않는다 = CLI 기본(개인 설정의 모델·effort)을 쓴다.
 * 2026-12-04부터 잡 호출은 덧붙는 맥락을 싣지 않는다(JOB_LEAN_FLAGS · 허용한 도구만 · 훅 끔 설정 파일) — 사용자 "불필요한 툴
 * 설명이나 지시문이나 들어갈 필요 없는 토큰들 있는지도 확인해주고". 한 줄 질문에 모델이 받은 입력(실측, sonnet): 저장소 폴더
 * 36,975 → 빈 작업 폴더 25,054 → 고정 플래그·도구 없음 5,957 → 훅 끔 4,652 토큰. 작업 폴더는 실행 쪽(llm-exec llmWorkspace)이 준다.
 */

/** 기록용 센티널 — "플래그를 안 넘겨 CLI 기본을 썼다"는 **사실의 기록**이다(≠ 기록 자체가 없음).
 *  여기 사는 이유: null → 플래그 미전달 변환이 buildClaudeArgs의 일이고, 그 null을 기록할 때
 *  무슨 문자열이 되는지는 같은 규약의 뒷면이라 한곳에 둔다.
 *  bare 문자열로 흩어 두면 한 군데 오타가 그럴듯한 가짜 provenance가 되는데 tsc도 테스트도 못 잡는다
 *  (러너는 scripts/라 테스트가 없다) — 그래서 상수 하나로 묶는다. */
export const CLI_DEFAULT = "cli-default";
/** 잡 호출에 늘 붙는 플래그 — MCP 서버(--strict-mcp-config에 --mcp-config가 없으면 하나도 띄우지 않는다) · 스킬과 슬래시 명령 ·
 *  세션 기록(잡 호출이 ~/.claude/projects에 쌓이지 않게). 기본 도구는 buildClaudeArgs가 허용한 것만 싣는다(--tools). */
const JOB_LEAN_FLAGS = ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"] as const;

/** 잡 호출 설정 파일의 내용 — 훅(플러그인이 세션 시작에 싣는 글 — 실측 1,305토큰) 끄기 하나. 개인 설정의 모델·effort·언어는 그대로
 *  따른다(정책의 model·effort 칸이 비면 개인 설정의 값이 곧 운영값이다 — 2026-12-04 그 값은 opus[1m] · high · 생각 켬).
 *  파일로 넘기는 이유: 명령줄 JSON은 win32 셸 경유가 큰따옴표를 벗겨 깨뜨린다. 파일은 실행 쪽(llm-exec llmWorkspace)이 만든다. */
export const CLAUDE_JOB_SETTINGS = { disableAllHooks: true } as const;

export function buildClaudeArgs(
  model: string | null,
  effort: string | null,
  opts?: { allowedTools?: readonly string[]; settingsFile?: string | null },
): string[] {
  // `--output-format json`은 **조건부가 아니다**(§8.1): 붙였다 뗐다 하면 어떤 회차는 봉투가 오고
  // 어떤 회차는 안 와서 파서가 두 형식을 영원히 견뎌야 한다. 봉투를 늘 받고 unwrapClaudeJson이
  // 한 겹 벗긴다 — 그 대가로 `is_error`·`api_error_status`를 읽을 수 있고, 한도(429)가 "Command
  // failed: claude.cmd -p" 한 줄로 뭉개지지 않는다(08-06 실패 18건이 정확히 그 상태였다).
  // 같은 봉투의 `modelUsage`(모델마다의 토큰 · 웹 검색 수)가 호출의 사용량과 실제로 답한 모델 id를 싣는다 — 별도 플래그 없이
  // parseClaudeUsage(jobs/call-usage.ts — 호출 종류 설계 §8)가 읽는다. 맨 위 `usage`는 주 모델만 싣는다(웹 검색은 다른 모델의 하위 호출이라 modelUsage에만 잡힌다 — 2026-12-06 실측).
  const args: string[] = ["-p", "--output-format", "json", ...JOB_LEAN_FLAGS];
  if (opts?.settingsFile) args.push("--settings", opts.settingsFile);
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  // allowedTools(벤치마크 엔티티 Task 5 — 검증기·벤치마크 절 보강의 WebSearch). 기본 도구는 허용한 것만 싣고(--tools — 빈 목록이면
  // "" = 도구 없음) 그 도구는 묻지 않고 쓰게 한다(--allowedTools — -p에는 물을 사람이 없다).
  // 쉼표 결합인 이유: 러너의 win32 경로가 shell 경유(execFileSync shell:true — note-run.ts callProvider,
  // 공급자 모듈 경유)라 공백 포함 인자는 셸에서 쪼개진다. claude CLI는 쉼표 구분 목록을 받는다.
  const tools = (opts?.allowedTools ?? []).join(",");
  args.push("--tools", tools);
  if (tools !== "") args.push("--allowedTools", tools);
  return args;
}

/**
 * stdout이 claude 봉투(`--output-format json`)면 그 JSON 객체를, 아니면 null — **"이 JSON이 봉투인가"의 한 자리**다. 본문 · 오류 신호를 푸는 unwrapClaudeJson과 사용량 · 답한 모델 id를 읽는
 * parseClaudeUsage(jobs/call-usage.ts — 호출 종류 설계 §8)가 같은 판정을 쓴다. 따로 정하면 한쪽만 답 JSON을 봉투로 읽는다 — 이 리포의 LLM 응답은 전부 JSON 객체이고 일부는 `usage` 키를 가진다.
 *
 * ⚠ **"JSON 객체다"만으로는 봉투가 아니다**. 봉투 키(`result`·`is_error`·`api_error_status`) 중 **하나라도 있을 때만** 봉투다(아래 unwrapClaudeJson 도크).
 * JSON이 아니거나 · 객체가 아니거나 · 봉투 키가 없으면 모두 "봉투가 아니다" — 오류가 아니다.
 */
export function parseClaudeEnvelope(stdout: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  return "result" in o || "is_error" in o || "api_error_status" in o ? o : null;
}

/** claude 봉투 한 겹. `--output-format json`의 뒷면이라 조립 옆에 둔다(한쪽만 바꾸면 곧바로 어긋난다). 본문 · 오류 신호만 담는다 — 사용량 · 답한 모델은 같은 봉투를 parseClaudeUsage(jobs/call-usage.ts)가 읽는다. */
export type ClaudeEnvelope = { text: string; isError: boolean; apiErrorStatus: number | null };

/**
 * `claude -p --output-format json`의 응답에서 본문·오류 신호를 뽑는다.
 *
 * **파싱 실패는 오류가 아니다** — raw를 `text`로 그대로 돌려준다. 이 함수를 지나가는 텍스트에는
 * 봉투 없는 것들이 섞여 있다(옵션을 모르는 CLI 버전·수동으로 만든 산출물·codex 응답이 같은
 * 배선을 탈 때). 봉투로 착각해 본문을 지우면 멀쩡한 회차가 빈손이 된다.
 *
 * ⚠ 그래서 **"JSON 객체다"만으로는 봉투가 아니다**(parseClaudeEnvelope). 이 리포의 LLM 응답은 전부 JSON 객체라
 * (노트·연결 제안·절 보강·검증) 객체를 곧 봉투로 보면 `result`가 없어 text가 ""가 되고, 멀쩡한
 * 노트 한 편이 빈손으로 지워진 채 "빈 응답" 폴백까지 낭비된다. 봉투 키(`result`·`is_error`·
 * `api_error_status`) 중 **하나라도 있을 때만** 봉투로 읽는다.
 * `api_error_status`를 숫자로 정규화하는 것도 같은 방어다(버전에 따라 문자열로 온다 —
 * 사이드 프로젝트 judge.py도 `st == 429 or str(st) == "429"` 둘 다 본다).
 */
export function unwrapClaudeJson(stdout: string): ClaudeEnvelope {
  const o = parseClaudeEnvelope(stdout);
  if (o == null) return { text: stdout, isError: false, apiErrorStatus: null };
  const status = Number(o.api_error_status);
  return {
    text: o.result == null ? "" : typeof o.result === "string" ? o.result : String(o.result),
    isError: o.is_error === true,
    apiErrorStatus: o.api_error_status != null && Number.isFinite(status) ? status : null,
  };
}
