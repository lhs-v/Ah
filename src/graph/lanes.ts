/** 분야 태그 → 전문가 레인 정규화 맵 (그래프 2.0 §4 — 데이터 파일: 레인 재구성은 코드가 아니라 여기 수정).
 * 레인 분할은 자동이 아니라 승격 규칙: 한 레인 내부 특정 주제 태그가 10편+이면 독립 레인 후보
 * (수동 확정 — 이정표와 동형의 제안→확정 철학). */

export const OTHER_LANE = "기타" as const;

export const LANES = [
  "NLP·LLM",
  "Vision",
  "Generative",
  "RL·Agent",
  "Multimodal·Audio",
  "Architecture",
  OTHER_LANE,
] as const;
export type Lane = (typeof LANES)[number];

// (구 TOPIC_TO_LANE·laneOfFields(fields→레인 정규화)는 07-19 제거 — 이정표 시스템 철거로 소비 0.
//  LANES·Lane·OTHER_LANE은 view3 LANE_HUE 키로만 존속 — 색 원천은 src/anchors/palette.ts.)
