/**
 * 인제스트 스텝 한글 라벨 한 벌 — 실패 논문 표시(/status 대기열의 실패 논문 · 인박스 수집 복구 카드의 "어느 단계에서 멈췄나").
 * 순수 모듈(import 0) — 클라 카드도 읽는다. 키는 ingest_jobs.step enum(src/db/schema.ts — 은퇴한 wiki 포함, 과거 원장 행이 있다).
 */
export const INGEST_STEP_LABEL: Readonly<Record<string, string>> = {
  fetch_pdf: "PDF 받기",
  extract: "텍스트 추출",
  metadata: "메타데이터",
  embed: "임베딩",
  reception: "인용 수집",
  references: "참고문헌",
  graph: "지도 반영",
  wiki: "위키",
  cwc: "CWC 연동",
};

/** 표 밖 스텝(새로 생긴 이름)은 원문 그대로. */
export function ingestStepLabel(step: string): string {
  return Object.prototype.hasOwnProperty.call(INGEST_STEP_LABEL, step) ? INGEST_STEP_LABEL[step] : step;
}
