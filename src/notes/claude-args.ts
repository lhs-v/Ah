/**
 * 노트 러너(scripts/note-run.ts)가 `claude -p`에 넘길 인자 조립 — DB·프로세스 접근 없는 순수 함수.
 * 실제 CLI 호출은 구독을 소모해 테스트할 수 없으므로, 조립만 여기로 분리해 단위 테스트한다
 * (note-run-guard.ts와 같은 방식 — 러너의 판단 조각을 src로 빼서 tests에서 import).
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
  const args = ["-p"];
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
