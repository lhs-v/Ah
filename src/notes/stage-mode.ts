// 노트 러너 실행 단계(`--stage note|suggest|enrich|verify|all`) — 순수 파서. 러너 본체는 import 시 main()이 돌아 테스트에서
// 못 부르므로, 판단 조각만 여기로 뺀다(claude-args.ts·note-run-guard.ts와 같은 관례).
//
//   both(기본) = **네 큐 모두** — A 큐(논문당 A→B 연속)를 먼저 채우고 남은 논문 예산으로 B 큐(B만),
//                그리고 **각자 별개 예산**으로 V 큐(신규 벤치마크 제안 검증)·D 큐(개념·분야 보강).
//   a = A 큐만(논문당 A만) · b = B 큐만(저장된 노트로 B만) · d = D 큐만(개념·분야 절 보강)
//   v = V 큐만(신규 벤치마크 제안 자동 검증 — 검증 라인 설계 §3).
//   both이 네 큐를 다 도는 이유: 예약 러너와 /status '지금 실행'은 --pass를 넘기지 않으므로(=both)
//   both이 A 큐만 보면 SUGGEST_PROMPT_VERSION을 올려 만든 B 백로그를 사람이 손으로 쳐야만 비울 수 있다.
//   V·D도 같은 이유로 both에 든다 — 다만 **예산이 각자 별개**라(개념·검증 1종 = claude -p 1회,
//   논문 1편 = 2회) 기본값 0으로 꺼져 있고 사용자가 /status에서 올려야 실제로 돈다.
//   큐 배분·예산은 select-targets.ts의 selectTargetsForMode / run-budget.ts가 판단한다(여기는 파싱만).
export const STAGE_MODES = ["a", "b", "d", "v", "both"] as const;
export type StageMode = (typeof STAGE_MODES)[number];

/** 인자 없으면 both(기존 동작 유지). 모르는 값은 throw — 오타를 조용히 기본값으로 흘리면
 *  의도와 다른 pass가 돌아 구독을 소모한다(특히 b를 치려다 실패해 both로 도는 것이 최악). */
export function parseStageMode(value: string | null): StageMode {
  if (value == null) return "both";
  const found = STAGE_MODES.find((m) => m === value);
  if (!found) throw new Error(`--pass 값이 잘못됐다: "${value}" (허용: ${STAGE_MODES.join("|")})`);
  return found;
}
