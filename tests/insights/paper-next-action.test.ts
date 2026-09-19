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

  it("offers review before exploration when memory exists", () => {
    expect(getPaperNextAction({ ...base, highlightCount: 1 }).kind).toBe("review");
    expect(getPaperNextAction({ ...base, hasNote: true }).kind).toBe("review");
    expect(getPaperNextAction({ ...base, pendingSuggestionCount: 1 }).kind).toBe("review");
  });

  it("falls back to exploration for a ready, untouched paper", () => {
    const action = getPaperNextAction(base);
    expect(action.kind).toBe("explore");
    expect(action.href).toBe("/graph?focus=paper-1&from=%2Flibrary");
  });
});
