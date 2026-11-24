/**
 * 저자 검증기 재시도 상한(저자 스펙 §4.7) — 선별 버킷 술어(select.ts)·지금 소속 사람 차례 술어(affiliation-review.ts)·다시 묻기(affiliation-reverify.ts)와
 * 페이지 배지("자동 처리 3회 실패")의 단일 원천. 잎 모듈인 까닭: select.ts가 affiliation-review.ts를 읽고(지금 소속 다시 찾기 버킷 — §16.6)
 * affiliation-review.ts가 이 값으로 술어를 세우므로, 값이 select.ts에 있으면 두 모듈이 서로를 읽어 먼저 읽힌 쪽에서 이 값이 아직 없다.
 * select.ts가 같은 이름으로 다시 내보낸다(옛 수입처 그대로).
 */
export const AUTHOR_VERIFY_MAX_ATTEMPTS = 3;
