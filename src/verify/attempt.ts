/**
 * 검증기 시도 수 규칙 한 벌 — 러너의 noteAttempt 훅(src/jobs/runners/verify.ts)이 넘기는 cause 중 **무엇이 대상의 시도를 태우는가**.
 *
 * "unparsed"(LLM이 답했는데 못 읽음)만 센다. "failed"(호출 자체의 실패 — 공급자 오류·로그인 만료 등 · buildPrompt/apply 예외)는
 * 대상 탓이 아니라 세지 않는다: 공급자 고장 3번에 대상이 "자동 처리 3회 실패"로 영구 탈락하면 사람이 하나씩 되살려야 한다.
 * 실패한 대상의 재시도 빈도는 러너의 단위 억제(unitCooldown)가 묶는다(한도 LimitError는 러너가 blocked로 따로 착지 — 훅을 안 부른다).
 *
 * 저자·기관·인용·출처 검증기의 noteAttempt 구현이 모두 이 함수를 지난다(검증기마다 규칙을 복제하지 않는다).
 * verifier.ts가 아니라 여기 둔 까닭: verifier.ts는 팩토리를 런타임 수입하고 팩토리는 apply를 수입한다 — apply가 verifier.ts에서
 * 값을 가져오면 순환이 된다(지금은 타입만 가져간다).
 */
export type AttemptCause = "unparsed" | "failed";

export function countsAsAttempt(cause: AttemptCause): boolean {
  return cause === "unparsed";
}
