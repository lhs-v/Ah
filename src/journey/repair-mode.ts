/**
 * 복구 카드의 갈래 판정 한 벌 — 여정 RepairCard(Home·논문 페이지)와 인박스 수집 복구 카드가 같이 쓴다. 순수(import 0).
 *
 * 서버 retry(src/app/api/papers/[id]/retry/logic.ts)의 실제 동작에 맞춘다:
 *   processing    → 기계가 돌리는 중(다시 시도 직후 fetch_pdf 재실행 등 — 본문이 아직 없어 단계는 repair다). 사람이 할 일이
 *                   없다: 행동을 내지 않고 "처리 중 — 끝나면 사라진다"고 사실대로 적는다(최종 리뷰 S1 — 결정 뒤에도 서버 목록에
 *                   남는 카드). retry도 실패 잡이 없어 404다.
 *   failed        → retryPaper — **arXiv ID를 무시하고** 실패한 잡을 다시 돌린다(fetch_pdf 실패도 이 길이라 본문 유무와 무관).
 *                   그래서 arXiv 입력칸을 내지 않는다(넣어도 쓰이지 않는 칸은 착시다). 출구 둘: 다시 시도 · PDF 올리기.
 *   needs_review  → requeueNeedsReview — arXiv ID(있으면) 또는 제목으로 메타 재해소. 본문이 있을 때만 의미가 있다.
 *   그 밖(본문 없음 ∧ failed 아님 — ready인데 pdf 없음 포함) → PDF 올리기뿐(재해소로 본문이 생기지 않는다; retry는 실패 잡이
 *                   없어 404).
 */
export type RepairMode = "processing" | "rerun_failed" | "resolve_meta" | "upload_only";

/** 복구 카드가 아는 논문 상태 — processing은 본문 없이 처리 중인 논문(getJourneyStage가 repair로 센다). */
export type RepairStatus = "needs_review" | "failed" | "processing";

export function repairMode(p: { status: RepairStatus; hasPdf: boolean }): RepairMode {
  if (p.status === "processing") return "processing";
  if (p.status === "failed") return "rerun_failed";
  return p.hasPdf ? "resolve_meta" : "upload_only";
}

/** 처리 중 갈래의 한 줄(여정 카드·인박스 카드가 같은 말). */
export const PROCESSING_NOTE = "처리 중 — 끝나면 사라진다";
