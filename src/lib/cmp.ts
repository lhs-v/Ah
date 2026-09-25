/**
 * 동률 가르기 — UTF-16 코드유닛 비교 한 벌(감사 A68: 사본 17벌을 여기로 합쳤다).
 *
 * `localeCompare`를 쓰지 않는 이유: 로케일(ICU)에 따라 순서가 바뀌면 같은 DB가 실행 환경마다 다른
 * 좌표·선택·저장 기준선(reviewed_paper_ids 등)을 낸다. 결정론이 필요한 정렬은 이 함수를 쓴다.
 * 사람이 읽는 목록(이름 드롭다운 등)만 로케일 정렬이 예외다.
 *
 * 순수 모듈 — import 0(클라 컴포넌트에서도 안전).
 */
export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
