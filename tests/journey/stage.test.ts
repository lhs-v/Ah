/**
 * 여정 단계 파생(스펙 §3.1 표) — 첫 번째 참인 단계가 현재 단계다. 순수 함수라 조합표로 못박는다.
 * 이 규칙을 /inbox 큐(T4)·카드 로더(T4)·논문 페이지(T5)·Home(T5)·getPaperNextAction(아래 Step 14~)이
 * 전부 공유하므로 **여기가 규칙의 유일한 핀**이다(화면마다 다른 단계를 말하는 것을 막는다).
 */
import { describe, it, expect } from "vitest";
import { getJourneyStage, isAwaitingNotes, type JourneyStageInput } from "@/journey/stage";

/** 기본은 "도착이 끝난 논문" = done. 각 it이 한 칸씩만 흔든다. */
const base: JourneyStageInput = {
  status: "ready",
  pdfPath: "/papers/p.pdf",
  noPdfReason: null,
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
};

describe("getJourneyStage — 순서 고정(repair → confirm_meta → done)", () => {
  it("status failed·needs_review 또는 pdf 없음이면 repair", () => {
    expect(getJourneyStage({ ...base, status: "failed" })).toBe("repair");
    expect(getJourneyStage({ ...base, status: "needs_review" })).toBe("repair");
    expect(getJourneyStage({ ...base, pdfPath: null })).toBe("repair");
  });

  // 서지만 있는 논문(2026-11-25 — 공개 PDF를 얻지 못한 까닭이 적힌 논문): PDF가 없어도 할 일이 아니다(카드·대기 수 없음 — 인박스 H6).
  //   실패·검토 대기는 여전히 복구다(까닭과 무관 — 그건 기계가 끝내지 못한 일). PDF를 붙이면 까닭이 지워진다(attach-pdf — 그때부터 보통 논문).
  it("PDF가 없어도 받을 곳이 없어서면(서지만 있는 논문) done — 까닭 셋 모두 · 실패·검토 대기는 그대로 repair", () => {
    for (const noPdfReason of ["no_open_pdf", "blocked", "gone"] as const) {
      expect(getJourneyStage({ ...base, pdfPath: null, noPdfReason })).toBe("done");
      expect(getJourneyStage({ ...base, pdfPath: null, noPdfReason, status: "processing" })).toBe("done");
      expect(getJourneyStage({ ...base, pdfPath: null, noPdfReason, status: "failed" })).toBe("repair");
      expect(getJourneyStage({ ...base, pdfPath: null, noPdfReason, status: "needs_review" })).toBe("repair");
    }
    // 까닭이 없는 PDF 없음은 종전대로 복구(받다 멈춘 논문)
    expect(getJourneyStage({ ...base, pdfPath: null, noPdfReason: null })).toBe("repair");
  });

  it("repair는 메타 확인을 이긴다", () => {
    expect(getJourneyStage({ ...base, status: "needs_review", metaSource: "title_match" })).toBe("repair");
  });

  it("제목 검색 경로만 confirm_meta — arxiv_id·manual·null은 무음", () => {
    expect(getJourneyStage({ ...base, metaSource: "title_match" })).toBe("confirm_meta");
    expect(getJourneyStage({ ...base, metaSource: "arxiv_id" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: "manual" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: null })).toBe("done");
  });

  // 폴백 사슬(2026-09-20 사용자 결정): S2 밖 경로로 붙은 논문도 **사람에게 묻지 않는다** —
  // 화면은 배지 하나(display-helpers metaSourceBadge)로 출처를 밝힐 뿐 확인 카드를 세우지 않는다.
  // 여기서 confirm_meta가 나오면 "자동으로 서재에 들어온다"는 결정이 깨진 것이다.
  it("arxiv_api는 카드 없음 — arXiv 서지로 붙어도 도착 확인을 묻지 않는다", () => {
    expect(getJourneyStage({ ...base, metaSource: "arxiv_api" })).toBe("done");
  });

  it("pdf_only도 카드 없음 — 서지 미확인이어도 복구 카드·확인 카드 대상이 아니다", () => {
    expect(getJourneyStage({ ...base, metaSource: "pdf_only" })).toBe("done");
  });

  it("확인 시각이 찍히면 confirm_meta에서 빠진다", () => {
    expect(getJourneyStage({
      ...base, metaSource: "title_match", metaConfirmedAt: new Date("2026-09-19T01:00:00Z"),
    })).toBe("done");
  });

  /**
   * 2026-09-20 사용자 결정 둘이 여기서 만난다 — 주 태스크는 사람에게 묻지 않고(분류 단계 폐지),
   * 새 개념은 인입에서 전부 자동 승인된다(개념 층 §0 K6 — 정리 단계 폐지). 그래서 "ready인데
   * 아직 사람이 손댈 것이 있는 논문"이라는 단계가 **둘 다 없다**: 도착만 확인되면 곧장 done이고,
   * 연결 제안은 카드를 세우지 않고 인박스 행(계보 원장)으로만 남는다.
   */
  it("ready면 곧장 done — 분류·정리 단계는 없다", () => {
    expect(getJourneyStage(base)).toBe("done");
    expect(getJourneyStage({ ...base, status: "processing" })).toBe("done");
  });
});

describe("isAwaitingNotes — 표시 전용 보조 상태(여정 §3.1 말미)", () => {
  // 러너가 실제로 집을 수 있는 논문의 기본형(ready·본문 있음·지도에서 뺀 것 아님 — M-1).
  const done = { stage: "done" as const, status: "ready" as const, hasFullText: true, mapStatus: "active" };

  it("done ∧ 노트 없음일 때만 참(프롬프트 버전은 더 이상 보지 않는다 — 개념 층 §5)", () => {
    expect(isAwaitingNotes({ ...done, hasNote: false })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true })).toBe(false);
  });

  it("아직 큐에 선 논문은 '노트 대기'가 아니다(남은 N에 이미 세어진다)", () => {
    for (const stage of ["repair", "confirm_meta"] as const) {
      expect(isAwaitingNotes({ ...done, stage, hasNote: false })).toBe(false);
    }
  });

  it("러너가 집지 못할 논문은 '노트 대기'가 아니다(processing·본문 없음·shelved)", () => {
    const base = { ...done, hasNote: false };
    expect(isAwaitingNotes({ ...base, status: "processing" })).toBe(false);
    expect(isAwaitingNotes({ ...base, status: "needs_review" })).toBe(false);
    expect(isAwaitingNotes({ ...base, hasFullText: false })).toBe(false);
    expect(isAwaitingNotes({ ...base, mapStatus: "shelved" })).toBe(false);
    expect(isAwaitingNotes(base)).toBe(true); // 대조군
  });
});
