/**
 * 기록 끄기 플래그 한 벌(스포트라이트 스펙 §4 "노출 기록" · §7 "방문 기록") — `localStorage["po:nolog"] === "1"`인 창은
 * 노출·클릭·방문을 보내지 않는다. 검증용 브라우저 창(실측·스크린샷)이 본 횟수 할인과 "안 가본 곳"을 더럽히지 않게 하는
 * 손잡이다. 방문 비콘(visit-beacon)과 홈 스포트라이트의 노출·클릭 기록이 같은 판정을 읽는다(R7 — 키 문자열이 두 벌이면
 * 한쪽만 꺼진다).
 * 순수 모듈 — import 0(클라 번들).
 */
export const NOLOG_KEY = "po:nolog";

/** 저장소가 막힌 창(사생활 모드·차단)에서는 getItem이 던진다 — 그 창은 플래그를 세울 수도 없었으니 "끄지 않음"이다.
 *  서버(window 없음)에서도 false — 판정은 브라우저에서만 의미가 있다. */
export function noLogSet(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(NOLOG_KEY) === "1";
  } catch {
    return false;
  }
}
