// 노트 러너 실행 모드(`--pass a|b|both`) — 순수 파서. 러너 본체는 import 시 main()이 돌아 테스트에서
// 못 부르므로, 판단 조각만 여기로 뺀다(claude-args.ts·note-run-guard.ts와 같은 관례).
//
//   both(기본) = Pass A → B 연속(분리 이전과 동일 동작) · a = A만 · b = 저장된 노트로 B만.
export const PASS_MODES = ["a", "b", "both"] as const;
export type PassMode = (typeof PASS_MODES)[number];

/** 인자 없으면 both(기존 동작 유지). 모르는 값은 throw — 오타를 조용히 기본값으로 흘리면
 *  의도와 다른 pass가 돌아 구독을 소모한다(특히 b를 치려다 실패해 both로 도는 것이 최악). */
export function parsePassMode(value: string | null): PassMode {
  if (value == null) return "both";
  const found = PASS_MODES.find((m) => m === value);
  if (!found) throw new Error(`--pass 값이 잘못됐다: "${value}" (허용: ${PASS_MODES.join("|")})`);
  return found;
}
