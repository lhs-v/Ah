import { describe, expect, it } from "vitest";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";

const base: PaperNextActionInput = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  // 여정 단계 입력(스펙 §3.1) — 구 hasPendingClassification 폐지. 기본은 "도착·분류가 끝난 논문".
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  readingProgress: null,
  highlightCount: 0,
  hasNoteSummary: false,
  pendingSuggestionCount: 0,
  from: "/library",
};

describe("getPaperNextAction", () => {
  it("prioritizes repair when the paper cannot be read", () => {
    expect(getPaperNextAction({ ...base, paperStatus: "failed" }).kind).toBe("repair");
    expect(getPaperNextAction({ ...base, pdfPath: null }).kind).toBe("repair");
  });

  // §4.B 도착 확인 — 제목 검색으로 붙은 서지는 사람이 한 번 봐야 한다. 목적지는 분류와 같은
  // /inbox?paper=(여정 카드 한 편 모드)이고 kind도 "triage"를 공유한다(CTA는 링크 하나).
  it("제목 검색 메타가 미확인이면 분류보다 먼저 서지 확인으로 보낸다", () => {
    const action = getPaperNextAction({
      ...base, metaSource: "title_match", metaConfirmedAt: null,
      triageConfirmedAt: null, readingProgress: 0.4, highlightCount: 2,
    });
    expect(action.kind).toBe("triage");
    expect(action.label).toBe("서지 확인");
    expect(action.href).toContain("/inbox?paper=paper-1");
  });

  it("확인 시각이 찍힌 제목 검색 논문은 서지 확인 단계가 아니다", () => {
    const action = getPaperNextAction({
      ...base, metaSource: "title_match", metaConfirmedAt: new Date("2026-09-19T01:00:00Z"),
    });
    expect(action.kind).toBe("explore");
  });

  it("prioritizes triage before reading progress or review work", () => {
    const action = getPaperNextAction({
      ...base,
      triageConfirmedAt: null,
      readingProgress: 0.4,
      highlightCount: 2,
      hasNoteSummary: true,
    });
    expect(action.kind).toBe("triage");
    expect(action.href).toContain("/inbox?paper=paper-1");
    expect(action.href).toContain("from=%2Flibrary");
  });

  it("resumes a partially read paper with the stored location", () => {
    const action = getPaperNextAction({ ...base, readingProgress: 0.42 });
    expect(action.kind).toBe("continue");
    expect(action.href).toContain("/papers/paper-1?resume=1");
  });

  // 리뷰 라운드 1(I-2): 회수 단계의 목적지는 신호마다 다르다 — /review?paper=는 하이라이트만
  // 보여주므로 하이라이트 없이 거기로 보내면 빈 피드가 뜬다.
  it("하이라이트가 있을 때만 /review로 보낸다", () => {
    const action = getPaperNextAction({ ...base, highlightCount: 1 });
    expect(action.kind).toBe("review");
    expect(action.href).toContain("/review?paper=paper-1");
  });

  it("하이라이트 없이 미처리 제안만 있으면 /inbox로 보낸다(분류 단계와 같은 목적지)", () => {
    const action = getPaperNextAction({ ...base, pendingSuggestionCount: 2 });
    expect(action.kind).toBe("triage");
    expect(action.href).toContain("/inbox?paper=paper-1");
    expect(action.reason).toContain("2건");
  });

  // 리뷰 라운드 2: 노트 단계의 도착은 **해시가 아니라 anchor + revealNoteSection 브리지**다.
  // 다음 행동은 탭 바 위 헤더(모든 탭 공통)에 있고 노트 절은 개요 탭 패널 안에만 렌더되므로,
  // 같은 라우트 + `#note-sec-…` 링크는 개요 밖 탭에서 조용히 무동작이 된다.
  it("하이라이트·제안 없이 요약 있는 노트만 있으면 노트 절 anchor를 준다(해시 링크가 아니라)", () => {
    const action = getPaperNextAction({ ...base, hasNoteSummary: true });
    expect(action.kind).toBe("note");
    expect(action.anchor).toBe("_summary");
    // href는 브리지 부재 시 폴백 — 해시를 달지 않는다(달아도 탭 밖에선 닿지 않으므로).
    expect(action.href).toBe("/papers/paper-1?from=%2Flibrary");
    expect(action.href).not.toContain("#");
  });

  it("요약 없는 노트는 note 단계로 가지 않는다(도착지 없는 단계 금지)", () => {
    // 구 노트: 행은 있으나 getNoteSummary가 null이라 note-view가 요약 블록을 통째로 뺀다.
    // page.tsx가 그 술어로 hasNoteSummary를 내리므로 여기선 false — 다음 우선순위로 흘러야 한다.
    expect(getPaperNextAction({ ...base, hasNoteSummary: false }).kind).toBe("explore");
    // 제안이 함께 있으면 노트가 아니라 제안 단계로 흐른다(빈 화면 대신 할 일이 있는 화면).
    expect(getPaperNextAction({ ...base, hasNoteSummary: false, pendingSuggestionCount: 1 }).kind).toBe("triage");
  });

  it("다른 단계에는 anchor가 붙지 않는다(링크로 닿는 목적지)", () => {
    expect(getPaperNextAction({ ...base, highlightCount: 1 }).anchor).toBeUndefined();
    expect(getPaperNextAction({ ...base, pendingSuggestionCount: 1 }).anchor).toBeUndefined();
    expect(getPaperNextAction(base).anchor).toBeUndefined();
  });

  it("셋이 겹치면 하이라이트 → 제안 → 노트 순으로 이긴다", () => {
    expect(getPaperNextAction({ ...base, highlightCount: 1, pendingSuggestionCount: 1, hasNoteSummary: true }).kind).toBe("review");
    expect(getPaperNextAction({ ...base, pendingSuggestionCount: 1, hasNoteSummary: true }).kind).toBe("triage");
  });

  it("falls back to exploration for a ready, untouched paper", () => {
    const action = getPaperNextAction(base);
    expect(action.kind).toBe("explore");
    expect(action.href).toBe("/graph?focus=paper-1&from=%2Flibrary");
  });
});
