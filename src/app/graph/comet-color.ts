/** 혜성 채널(급상승·트렌딩) 색의 단일 원천 — G-1.
 *
 *  이전 결함: 계보 카드의 🔥 트렌딩 표기가 "#f2994a"였고 이는 `HUE.generative`와 **완전 동일
 *  리터럴**이었다. 그 카드는 "지도 위 점의 범례를 겸한다"고 선언한 컴포넌트이고 바로 위 줄에
 *  위성 견본이 있다 — 즉 생성모델 Area 색으로 "급상승"을 말하고 있었다(Task 1이 위성에서
 *  퇴출한 충돌과 동종). 트렌딩은 지도에서 이미 혜성 꼬리가 말하므로 그 머리색과 정합시킨다.
 *
 *  소비처가 알파만 달리 쓰므로(꼬리 머리 0.25 · 꼬리 끝 0 · 카드 텍스트 1) 완성된 색 문자열이
 *  아니라 RGB 1개 + 알파 함수로 둔다. satellite-encoding.ts와 같은 자리·같은 역할:
 *  지도와 카드가 공유하는 인코딩 상수는 tsx 밖의 순수 모듈이 갖는다. */
export const COMET_RGB = "255,240,200";

/** 혜성색 + 알파. 지도 꼬리 그라데이션·범례 견본·카드 🔥가 모두 이 함수를 통과한다. */
export const cometColor = (alpha: number): string => `rgba(${COMET_RGB},${alpha})`;

/** 혜성 띠 꼬리(지도 UX §4.2 — fx cometTail, 시안 v2): 띠 머리 쪽 알파(끝 0까지 선형) · 먼지 입자 갓 난 알파(나이에 따라 0) ·
 *  끝에서의 휨(띠 시작 폭 대비 — 배경 회전 방향). 헤일-밥·Stellarium 혜성처럼 꼬리는 머리보다 훨씬 길고 옅다. */
export const COMET_TAIL_ALPHA = 0.1; // 시안 v2 실측(폴드 Z0 "탐조등") 0.18 → 0.10
export const COMET_DUST_ALPHA = 0.3;
export const COMET_TAIL_BEND = 0.15;
