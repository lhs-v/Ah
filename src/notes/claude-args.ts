/**
 * 노트 러너(scripts/note-run.ts)가 `claude -p`에 넘길 인자 조립 — DB·프로세스 접근 없는 순수 함수.
 * 실제 CLI 호출은 구독을 소모해 테스트할 수 없으므로, 조립만 여기로 분리해 단위 테스트한다
 * (src/jobs/scheduler.ts와 같은 방식 — 러너의 판단 조각을 src로 빼서 tests에서 import).
 *
 * model·effort 모두 null이면 `-p`만 넘어간다 = 두 옵션 도입 전과 완전히 동일한 호출.
 */

/** 기록용 센티널 — "플래그를 안 넘겨 CLI 기본을 썼다"는 **사실의 기록**이다(≠ 기록 자체가 없음).
 *  여기 사는 이유: null → 플래그 미전달 변환이 buildClaudeArgs의 일이고, 그 null을 기록할 때
 *  무슨 문자열이 되는지는 같은 규약의 뒷면이라 한곳에 둔다.
 *  bare 문자열로 흩어 두면 한 군데 오타가 그럴듯한 가짜 provenance가 되는데 tsc도 테스트도 못 잡는다
 *  (러너는 scripts/라 테스트가 없다) — 그래서 상수 하나로 묶는다. */
export const CLI_DEFAULT = "cli-default";
export function buildClaudeArgs(
  model: string | null,
  effort: string | null,
  opts?: { allowedTools?: readonly string[] },
): string[] {
  // `--output-format json`은 **조건부가 아니다**(§8.1): 붙였다 뗐다 하면 어떤 회차는 봉투가 오고
  // 어떤 회차는 안 와서 파서가 두 형식을 영원히 견뎌야 한다. 봉투를 늘 받고 unwrapClaudeJson이
  // 한 겹 벗긴다 — 그 대가로 `is_error`·`api_error_status`를 읽을 수 있고, 한도(429)가 "Command
  // failed: claude.cmd -p" 한 줄로 뭉개지지 않는다(08-06 실패 18건이 정확히 그 상태였다).
  const args = ["-p", "--output-format", "json"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  // allowedTools(벤치마크 엔티티 Task 5 — Pass D benchmark 종의 WebSearch). 미지정·빈 배열이면 플래그
  // 자체를 안 붙인다 = 기존 호출(Pass A/B·개념·분야 D)과 **바이트 동일**(계약 테스트가 못박음).
  // 쉼표 결합인 이유: 러너의 win32 경로가 shell 경유(execFileSync shell:true — note-run.ts callProvider,
  // 공급자 모듈 경유)라 공백 포함 인자는 셸에서 쪼개진다. claude CLI는 쉼표 구분 목록을 받는다.
  if (opts?.allowedTools != null && opts.allowedTools.length > 0)
    args.push("--allowedTools", opts.allowedTools.join(","));
  return args;
}

/** claude 봉투 한 겹. `--output-format json`의 뒷면이라 조립 옆에 둔다(한쪽만 바꾸면 곧바로 어긋난다). */
export type ClaudeEnvelope = { text: string; isError: boolean; apiErrorStatus: number | null };

/**
 * `claude -p --output-format json`의 응답에서 본문·오류 신호를 뽑는다.
 *
 * **파싱 실패는 오류가 아니다** — raw를 `text`로 그대로 돌려준다. 이 함수를 지나가는 텍스트에는
 * 봉투 없는 것들이 섞여 있다(옵션을 모르는 CLI 버전·수동으로 만든 산출물·codex 응답이 같은
 * 배선을 탈 때). 봉투로 착각해 본문을 지우면 멀쩡한 회차가 빈손이 된다.
 *
 * ⚠ 그래서 **"JSON 객체다"만으로는 봉투가 아니다**. 이 리포의 LLM 응답은 전부 JSON 객체라
 * (노트·연결 제안·절 보강·검증) 객체를 곧 봉투로 보면 `result`가 없어 text가 ""가 되고, 멀쩡한
 * 노트 한 편이 빈손으로 지워진 채 "빈 응답" 폴백까지 낭비된다. 봉투 키(`result`·`is_error`·
 * `api_error_status`) 중 **하나라도 있을 때만** 봉투로 읽는다.
 * `api_error_status`를 숫자로 정규화하는 것도 같은 방어다(버전에 따라 문자열로 온다 —
 * 사이드 프로젝트 judge.py도 `st == 429 or str(st) == "429"` 둘 다 본다).
 */
export function unwrapClaudeJson(stdout: string): ClaudeEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { text: stdout, isError: false, apiErrorStatus: null };
  }
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { text: stdout, isError: false, apiErrorStatus: null };
  }
  const o = parsed as { result?: unknown; is_error?: unknown; api_error_status?: unknown };
  const isEnvelope = "result" in o || "is_error" in o || "api_error_status" in o;
  if (!isEnvelope) return { text: stdout, isError: false, apiErrorStatus: null };
  const status = Number(o.api_error_status);
  return {
    text: o.result == null ? "" : typeof o.result === "string" ? o.result : String(o.result),
    isError: o.is_error === true,
    apiErrorStatus: o.api_error_status != null && Number.isFinite(status) ? status : null,
  };
}
