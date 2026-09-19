import { withFrom } from "@/app/nav-back";
import { SUMMARY_KEY, noteSectionElementId } from "@/notes/types";

export type PaperNextActionKind = "repair" | "triage" | "continue" | "review" | "note" | "explore";

/** 정리 노트 요약 절의 DOM id(note-view가 부여하는 단일 계약) — 개요 탭이 기본이라 해시만으로 닿는다. */
const NOTE_SUMMARY_HASH = `#${noteSectionElementId(SUMMARY_KEY)}`;

export type PaperNextAction = {
  kind: PaperNextActionKind;
  label: string;
  href: string;
  reason: string;
};

export type PaperNextActionInput = {
  paperId: string;
  paperStatus: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  hasPendingClassification: boolean;
  readingProgress: number | null;
  highlightCount: number;
  hasNote: boolean;
  pendingSuggestionCount: number;
  from: string;
};

/**
 * 개인 연구 루프에서 한 논문을 열었을 때의 다음 행동을 결정한다.
 * 우선순위는 복구 → 분류 → 이어 읽기 → 기억 회수 → 탐색으로 고정하고,
 * 기억 회수 단계 안에서만 신호별로 목적지가 갈린다(하이라이트 → 제안 → 노트, 리뷰 라운드 1 I-2).
 * 이 함수는 DB/localStorage를 읽지 않고, 서버와 클라이언트 모두에서 같은 규칙을 쓴다.
 */
export function getPaperNextAction(input: PaperNextActionInput): PaperNextAction {
  const paperHref = withFrom(`/papers/${input.paperId}`, input.from);

  if (input.paperStatus === "failed" || input.paperStatus === "needs_review" || input.pdfPath == null) {
    return {
      kind: "repair",
      label: "처리 확인",
      href: paperHref,
      reason: "본문을 읽기 전에 PDF 또는 메타데이터 처리를 확인해야 합니다.",
    };
  }

  if (input.hasPendingClassification) {
    return {
      kind: "triage",
      label: "분류하기",
      href: withFrom(`/inbox?paper=${encodeURIComponent(input.paperId)}`, input.from),
      reason: "이 논문을 내 연구 분야에 배치하면 이후 탐색과 그래프가 더 정확해집니다.",
    };
  }

  if (input.readingProgress != null && input.readingProgress > 0 && input.readingProgress < 0.95) {
    return {
      kind: "continue",
      label: "이어 읽기",
      href: withFrom(`/papers/${input.paperId}?resume=1`, input.from),
      reason: `지난번 읽던 위치(${Math.round(input.readingProgress * 100)}%)에서 계속합니다.`,
    };
  }

  // 회수 단계는 목적지가 셋으로 갈린다(리뷰 라운드 1, I-2). /review?paper=는 **하이라이트만**
  // 보여주므로 하이라이트 없이 이 화면으로 보내면 빈 피드가 뜬다 — 신호마다 실제로 그것이 있는
  // 화면으로 보낸다: 하이라이트→/review · 미처리 제안→/inbox(위 분류 단계와 같은 목적지) ·
  // 노트→개요 탭의 정리 노트 절(개요가 기본 탭이라 해시만으로 닿는다).
  if (input.highlightCount > 0) {
    return {
      kind: "review",
      label: "정리·재검토",
      href: withFrom(`/review?paper=${encodeURIComponent(input.paperId)}`, input.from),
      reason: "이 논문에서 남긴 하이라이트와 메모를 다시 확인합니다.",
    };
  }

  // 미처리 제안은 결정이 남은 일이라 읽을거리(노트)보다 앞에 둔다.
  if (input.pendingSuggestionCount > 0) {
    return {
      kind: "triage",
      label: "제안 확인",
      href: withFrom(`/inbox?paper=${encodeURIComponent(input.paperId)}`, input.from),
      reason: `이 논문의 정리 노트에서 나온 연결 제안 ${input.pendingSuggestionCount}건이 결정을 기다립니다.`,
    };
  }

  if (input.hasNote) {
    return {
      kind: "note",
      label: "정리 노트 보기",
      href: withFrom(`/papers/${input.paperId}${NOTE_SUMMARY_HASH}`, input.from),
      reason: "아직 하이라이트는 없습니다 — 먼저 정리 노트로 이 논문의 뼈대를 봅니다.",
    };
  }

  return {
    kind: "explore",
    label: "다음 논문 찾기",
    href: withFrom(`/graph?focus=${encodeURIComponent(input.paperId)}`, input.from),
    reason: "인용 관계와 연구 그래프에서 다음 읽을 논문을 찾습니다.",
  };
}
