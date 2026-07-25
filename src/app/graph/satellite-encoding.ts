/** 위성 인코딩(G-1): 색은 Area 팔레트에서 영구 반납했다 — 구분은 모양으로만 한다.
 *  이전: 모델=#f2994a(=HUE.generative)·데이터셋=#5ecb8a(=HUE.vision) → 지도에서 Area 색과 오독.
 *  위성은 "이 논문에 딸린 자원이 있다"는 부가 정보이고 Area는 본질 분류다 — 같은 채널(색)을 다투지 않는다.
 *  지도 렌더·계보 카드·범례·계약 테스트의 단일 원천(리터럴 이중화 금지). */

/** 위성 단일 색 — 무채 고명도 1색(어느 Area hue보다 밝다. 명도 차 계약은 satellite-encoding.test.ts). */
export const SAT_COLOR = "#e8edff";

/** 위성 3종 모양 — 1.5px에서도 실루엣이 구분되는 조합만: 채운 원 / 채운 사각 / 윤곽 원.
 *  (채움-윤곽 대비 + 원-각 대비). 크기 인코딩은 레포만 유지(stars log). */
export const SAT_SHAPE = { repo: "disc", model: "square", dataset: "ring" } as const;

export type SatShape = (typeof SAT_SHAPE)[keyof typeof SAT_SHAPE];
