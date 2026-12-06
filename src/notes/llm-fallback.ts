// LLM 공급자 폴백 규칙(공급자 이중화 설계 §5) — 순수 모듈. 실제 실행(execFileSync 등)은 exec로
// 주입받으므로 이 파일은 프로세스도 네트워크도 모른다(테스트가 exec만 갈아끼운다).
//
// 폴백 사유는 **가용성**만이다: 주 공급자가 throw하거나(실행 실패·timeout·비정상 종료) 빈 응답
// (공백만)을 돌려준 경우. 문자열이 돌아왔다면 내용은 보지 않는다 — 파싱 실패는 출력 품질 문제라
// 보조로 바꿔도 나아진다는 보장이 없고, 오히려 회당 호출 수만 두 배로 태운다.
// 보조가 빈 문자열을 돌려주면 그대로 반환한다(fellBack true·text "" — 이후 파서의 빈손 착지 경로).
//
// exec가 돌려주는 것은 답 본문 + 사용량(ExecResult — 호출 종류 설계 §8)이다. 빈 응답 판정은 본문(`.text`)으로 하고, 사용량 · 답한 모델 id는 **답한 쪽의 것**이 본문과 함께 따라온다
// (답하지 못한 주의 것은 어디에도 남지 않는다 — 센 값은 답이 온 호출만).

import type { ExecResult } from "@/jobs/call-usage";
import { LimitError } from "./llm-limit";

/** 폴백 규칙(§5) — exec를 주입받는 순수 함수. 결과 = 답한 쪽의 ExecResult(text · usage · answeredId) + fellBack · used.
 *
 *  - 주 성공(비어 있지 않은 응답) → 보조는 부르지 않는다(`fellBack: false`).
 *  - 주 throw 또는 빈 응답 → 보조 **1회**만 시도(`fellBack: true`).
 *  - 둘 다 실패 → **주의 원 예외**를 던진다(보조 예외는 삼킨다 — 원인 진단은 주 공급자 쪽이다).
 *  - 둘 다 실패인데 **보조가 한도**(LimitError)면 그것을 던진다 — 한도는 "주 공급자 진단"이 아니라
 *    "지금은 아무도 못 답한다"는 사실이고, 러너가 그 사실을 blocked로 읽어야 한다(§8.2·§8.3).
 *  - `secondary == null`(폴백 off) → 주의 동작 그대로다: 예외는 그대로 전파, 빈 응답도 그대로 반환.
 */
export function runWithFallback<C>(
  primary: C,
  secondary: C | null,
  exec: (cmd: C) => ExecResult,
): ExecResult & { fellBack: boolean; used: C } {
  let primaryError: unknown = null;
  try {
    const result = exec(primary);
    // 폴백 off면 빈 응답도 그대로 돌려준다(기존 단일 공급자 동작 무손).
    if (secondary == null || result.text.trim() !== "") return { ...result, fellBack: false, used: primary };
    primaryError = new Error("빈 응답");
  } catch (e) {
    primaryError = e;
    if (secondary == null) throw e;
  }
  try {
    return { ...exec(secondary), fellBack: true, used: secondary };
  } catch (e) {
    // 보조가 한도면 그 예외를 올린다(§8.2) — 주의 원 예외로 덮으면 러너가 한도를 못 보고
    // 일반 실패로 회차를 이어가다 다음 대상에서 또 한도에 걸린다(도입 전 실제 동작).
    if (e instanceof LimitError) throw e;
    throw primaryError;
  }
}
