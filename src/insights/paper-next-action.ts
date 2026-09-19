import { withFrom } from "@/app/nav-back";
import { SUMMARY_KEY } from "@/notes/types";
import { getJourneyStage } from "@/journey/stage";
import type { MetaSource } from "@/db/schema";

export type PaperNextActionKind = "repair" | "triage" | "continue" | "review" | "note" | "explore";

export type PaperNextAction = {
  kind: PaperNextActionKind;
  label: string;
  href: string;
  reason: string;
  /**
   * kind "note" 전용 — 개요 탭 정리 노트 절의 키(revealNoteSection 브리지 인자).
   *
   * **해시 링크로는 닿지 않는다**(리뷰 라운드 2): 다음 행동은 탭 바 위 헤더에 있어 모든 탭에서
   * 보이는데 탭 패널은 `active === "overview"`일 때만 렌더된다. 개요 밖 탭에서 같은 라우트 +
   * `#note-sec-…`를 누르면 리마운트도 없고 대상 요소도 DOM에 없어 **조용히 무동작**이다.
   * 그래서 클라(paper-next-action.tsx)가 이 키로 revealNoteSection(탭 전환 + 요소 폴링 + 스크롤)을
   * 부른다. href는 브리지가 없을 때의 폴백(논문 페이지 자신)으로만 남는다.
   */
  anchor?: string;
};

export type PaperNextActionInput = {
  paperId: string;
  paperStatus: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  /** 여정 단계 입력(스펙 §3.1) — 규칙은 getJourneyStage 한 곳에만 산다. 구 hasPendingClassification은
   *  폐지했다: "미분류 인박스 행이 있나"는 분류 단계의 **증상**이었을 뿐이고, 정본은 triageConfirmedAt다
   *  (행이 없는 0개 논문·건너뛰기 논문에서 둘이 갈렸다 — §4.C). */
  metaSource: MetaSource | null;
  metaConfirmedAt: Date | null;
  triageConfirmedAt: Date | null;
  readingProgress: number | null;
  highlightCount: number;
  /** 정리 노트의 **요약 절이 실재하는가**(getNoteSummary != null — note-view가 쓰는 같은 술어).
   *  노트 행 유무가 아니다: 구 노트는 요약이 없어 화면에 도착지가 없다. */
  hasNoteSummary: boolean;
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
  const inboxHref = withFrom(`/inbox?paper=${encodeURIComponent(input.paperId)}`, input.from);
  // 여정 단계는 /inbox 큐·카드와 **같은 함수**에서 온다(규칙 이중 기술 금지 — 스펙 §3.1 말미).
  const stage = getJourneyStage({
    status: input.paperStatus,
    pdfPath: input.pdfPath,
    metaSource: input.metaSource,
    metaConfirmedAt: input.metaConfirmedAt,
    triageConfirmedAt: input.triageConfirmedAt,
    pendingSuggestionCount: input.pendingSuggestionCount,
  });

  if (stage === "repair") {
    return {
      kind: "repair",
      label: "처리 확인",
      href: paperHref,
      reason: "본문을 읽기 전에 PDF 또는 메타데이터 처리를 확인해야 합니다.",
    };
  }

  // 도착 확인(§4.B) — 목적지·kind는 분류와 같다(/inbox?paper=의 여정 카드 한 편 모드가 둘을 다 연다).
  if (stage === "confirm_meta") {
    return {
      kind: "triage",
      label: "서지 확인",
      href: inboxHref,
      reason: "제목 검색으로 붙은 서지 정보라 맞는 논문인지 한 번 확인해야 합니다.",
    };
  }

  if (stage === "classify") {
    return {
      kind: "triage",
      label: "분류하기",
      href: inboxHref,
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

  // 미처리 제안은 결정이 남은 일이라 읽을거리(노트)보다 앞에 둔다. 여기까지 왔다면 stage는
  // suggest 아니면 done이다(repair·confirm_meta·classify는 위에서 이미 반환했다).
  if (stage === "suggest") {
    return {
      kind: "triage",
      label: "제안 확인",
      href: inboxHref,
      reason: `이 논문의 정리 노트에서 나온 연결 제안 ${input.pendingSuggestionCount}건이 결정을 기다립니다.`,
    };
  }

  // hasNoteSummary — "노트 행이 있다"가 아니라 **요약 절이 실재한다**(getNoteSummary != null).
  // 구 노트는 summary=null이라 note-view가 그 블록을 통째로 빼므로, 행 유무로 판정하면
  // 도착지 없는 단계로 보내게 된다(리뷰 라운드 2). 요약 없는 노트는 다음 우선순위로 흐른다.
  if (input.hasNoteSummary) {
    return {
      kind: "note",
      label: "정리 노트 보기",
      // 브리지 부재 시 폴백 — 같은 논문 페이지(개요가 기본 탭이라 최소한 노트가 보이는 곳).
      href: withFrom(`/papers/${input.paperId}`, input.from),
      anchor: SUMMARY_KEY,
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
