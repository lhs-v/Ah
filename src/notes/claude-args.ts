/**
 * 노트 러너(scripts/note-run.ts)가 `claude -p`에 넘길 인자 조립 — DB·프로세스 접근 없는 순수 함수.
 * 실제 CLI 호출은 구독을 소모해 테스트할 수 없으므로, 조립만 여기로 분리해 단위 테스트한다
 * (note-run-guard.ts와 같은 방식 — 러너의 판단 조각을 src로 빼서 tests에서 import).
 *
 * model·effort 모두 null이면 `-p`만 넘어간다 = 두 옵션 도입 전과 완전히 동일한 호출.
 */
export function buildClaudeArgs(model: string | null, effort: string | null): string[] {
  const args = ["-p"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  return args;
}
