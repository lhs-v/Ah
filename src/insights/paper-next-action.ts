import { withFrom } from "@/app/nav-back";

export type PaperNextActionKind = "repair" | "triage" | "continue" | "review" | "explore";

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
 * 우선순위는 복구 → 분류 → 이어 읽기 → 기억 회수 → 탐색으로 고정한다.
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

  if (input.highlightCount > 0 || input.hasNote || input.pendingSuggestionCount > 0) {
    return {
      kind: "review",
      label: "정리·재검토",
      href: withFrom(`/review?paper=${encodeURIComponent(input.paperId)}`, input.from),
      reason: "이 논문에서 남긴 하이라이트와 메모를 다시 확인합니다.",
    };
  }

  return {
    kind: "explore",
    label: "다음 논문 찾기",
    href: withFrom(`/graph?focus=${encodeURIComponent(input.paperId)}`, input.from),
    reason: "인용 관계와 연구 그래프에서 다음 읽을 논문을 찾습니다.",
  };
}
