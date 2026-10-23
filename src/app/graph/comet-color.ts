/** 혜성 채널(인용 급증 — 혜성 2묶음 C) 색의 단일 원천 — G-1.
 *
 *  이전 결함: 계보 카드의 🔥 트렌딩 표기가 "#f2994a"였고 이는 `HUE.generative`와 **완전 동일
 *  리터럴**이었다. 그 카드는 "지도 위 점의 범례를 겸한다"고 선언한 컴포넌트이고 바로 위 줄에
 *  위성 견본이 있다 — 즉 생성모델 Area 색으로 "급상승"을 말하고 있었다(Task 1이 위성에서
 *  퇴출한 충돌과 동종). 급상승은 지도에서 혜성이 말하므로 그 색과 정합시킨다.
 *  (혜성 2묶음: 카드는 이제 색이 아니라 "인용 +n/주" 글자로 말한다 — 이 색의 소비처는 지도 코마·꼬리·먼지와 범례 견본.)
 *
 *  소비처가 알파만 달리 쓰므로(코마 중심점 · 꼬리 띠 · 먼지 입자 · 범례) 완성된 색 문자열이
 *  아니라 RGB 1개 + 알파 함수로 둔다. satellite-encoding.ts와 같은 자리·같은 역할:
 *  지도와 카드가 공유하는 인코딩 상수는 tsx 밖의 순수 모듈이 갖는다. 연출 수치(코마·이온·먼지 꼬리 폭·알파)는 fx-scale. */
export const COMET_RGB = "255,240,200";

/** 혜성색 + 알파. 지도 코마·꼬리·먼지·범례 견본이 모두 이 함수를 통과한다. */
export const cometColor = (alpha: number): string => `rgba(${COMET_RGB},${alpha})`;

/** 먼지 입자 갓 난 알파(나이에 따라 0) · 먼지 꼬리 끝에서의 휨(띠 시작 폭 대비 — 배경 회전 방향, 이온 꼬리는 곧다).
 *  헤일-밥·Stellarium 혜성처럼 꼬리는 머리보다 훨씬 길고 옅다. (구 COMET_TAIL_ALPHA 0.10 — 띠 한 줄 시절 — 는 fx-scale
 *  COMET_ION_ALPHA·COMET_DUST_TAIL_ALPHA 둘이 대신한다.) */
export const COMET_DUST_ALPHA = 0.3;
export const COMET_TAIL_BEND = 0.15;
