import { describe, expect, it } from "vitest";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";

const base: PaperNextActionInput = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  hasPendingClassification: false,
  readingProgress: null,
  highlightCount: 0,
  hasNote: false,
  pendingSuggestionCount: 0,
  from: "/library",
};

describe("getPaperNextAction", () => {
  it("prioritizes repair when the paper cannot be read", () => {
    expect(getPaperNextAction({ ...base, paperStatus: "failed" }).kind).toBe("repair");
    expect(getPaperNextAction({ ...base, pdfPath: null }).kind).toBe("repair");
  });

  it("prioritizes triage before reading progress or review work", () => {
    const action = getPaperNextAction({
      ...base,
      hasPendingClassification: true,
      readingProgress: 0.4,
      highlightCount: 2,
      hasNote: true,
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

  it("하이라이트·제안 없이 노트만 있으면 개요 탭의 정리 노트 절로 보낸다", () => {
    const action = getPaperNextAction({ ...base, hasNote: true });
    expect(action.kind).toBe("note");
    expect(action.href).toBe("/papers/paper-1?from=%2Flibrary#note-sec-_summary");
  });

  it("셋이 겹치면 하이라이트 → 제안 → 노트 순으로 이긴다", () => {
    expect(getPaperNextAction({ ...base, highlightCount: 1, pendingSuggestionCount: 1, hasNote: true }).kind).toBe("review");
    expect(getPaperNextAction({ ...base, pendingSuggestionCount: 1, hasNote: true }).kind).toBe("triage");
  });

  it("falls back to exploration for a ready, untouched paper", () => {
    const action = getPaperNextAction(base);
    expect(action.kind).toBe("explore");
    expect(action.href).toBe("/graph?focus=paper-1&from=%2Flibrary");
  });
});
