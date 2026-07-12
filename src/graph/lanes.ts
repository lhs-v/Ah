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

// 주제 태그만 등재 — 미등재 태그는 자동 통과(속성으로 취급).
// 알려진 속성 태그: Open, Efficiency, Scaling, Evaluation, Long Context, Self-Supervised, Foundation.
// (Evaluation-only 논문(Chatbot Arena)은 관례상 기타 레인 — 평가 방법론을 별도 주제로 볼지는 추후 결정.)
const TOPIC_TO_LANE: Record<string, Lane> = {
  LLM: "NLP·LLM", NLP: "NLP·LLM", Reasoning: "NLP·LLM", Alignment: "NLP·LLM",
  Instruction: "NLP·LLM", RAG: "NLP·LLM", Code: "NLP·LLM", Embedding: "NLP·LLM",
  Translation: "NLP·LLM", Tokenization: "NLP·LLM",
  Vision: "Vision", Detection: "Vision", "3D": "Vision",
  Generative: "Generative", Diffusion: "Generative",
  RL: "RL·Agent", Agent: "RL·Agent", "World Model": "RL·Agent", Games: "RL·Agent",
  Simulation: "RL·Agent", Robotics: "RL·Agent", "Meta-Learning": "RL·Agent",
  Multimodal: "Multimodal·Audio", Audio: "Multimodal·Audio",
  Architecture: "Architecture", MoE: "Architecture", Optimization: "Architecture",
  Theory: "Architecture", Systems: "Architecture",
};

/** fields를 앞에서부터 훑어 첫 매칭 주제 태그의 레인. 없으면 null — 호출자가 개념 다수결 추정
 * 또는 OTHER_LANE 처리 (스펙 2026-07-12 보정: 기타 블랙홀 방지). */
export function laneOfFields(fields: string[]): Lane | null {
  for (const f of fields) {
    const lane = TOPIC_TO_LANE[f];
    if (lane) return lane;
  }
  return null;
}
