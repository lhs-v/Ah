// [+ 수집] 응답 → 상태(audit A29): queued·exists 밖에서는 idle로 되돌아와야 한다(구: "queued"에 남아 영구 비활성).
import { describe, expect, it } from "vitest";
import { collectLabel, collectOutcome } from "@/app/collect-button";

describe("collectOutcome", () => {
  it("queued·exists는 그 상태와 paperId", () => {
    expect(collectOutcome({ result: "queued", paperId: "p1" })).toEqual({ state: "queued", paperId: "p1", note: null });
    expect(collectOutcome({ result: "exists", paperId: "p2" })).toEqual({ state: "exists", paperId: "p2", note: null });
  });

  it("not_collectable(400 — 신원이 하나도 없다)은 idle + 사유 — 다시 누를 수 있다", () => {
    const out = collectOutcome({ result: "not_collectable" });
    expect(out.state).toBe("idle");
    expect(out.note).toBe("들일 신원이 없다(arXiv·Semantic Scholar·DOI 없음)");
  });

  it("오류 본문({error})·깨진 본문도 idle + 사유", () => {
    expect(collectOutcome({ error: "boom" })).toEqual({ state: "idle", paperId: null, note: "수집 실패 — boom" });
    expect(collectOutcome(null).state).toBe("idle");
    expect(collectOutcome(null).note).toBeTruthy();
  });
});

// 버튼 글자 = 수집 입구가 고르는 갈래(collect-rule pdfSourceOf 한 벌 — 2026-11-25): 받을 PDF가 있으면 "+ 수집", 없으면 서지만 있는 논문으로 들인다.
describe("collectLabel", () => {
  it("arXiv·공개 PDF가 있으면 + 수집 · 없으면 + 서지만 수집(그 뜻을 title로)", () => {
    expect(collectLabel({ arxivId: "2501.00001" }).label).toBe("+ 수집");
    expect(collectLabel({ s2Id: "S1", openAccessPdfUrl: "https://x.org/a.pdf" }).label).toBe("+ 수집");
    expect(collectLabel({ s2Id: "S1" })).toEqual({
      label: "+ 서지만 수집", title: "arXiv에도 공개 PDF에도 없어 본문(PDF) 없이 서지만 들입니다 — PDF는 논문 페이지에서 올릴 수 있습니다",
    });
  });
});
