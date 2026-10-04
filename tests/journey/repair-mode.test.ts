/**
 * 복구 카드 갈래(src/journey/repair-mode.ts) — 서버 retry(src/app/api/papers/[id]/retry/logic.ts)가 실제로 하는 일과 같아야 한다:
 * failed = 실패 잡 재실행(arXiv ID 무시) · needs_review = 메타 재해소(본문 있을 때) · 본문 없음 ∧ 실패 아님 = 업로드뿐.
 */
import { describe, it, expect } from "vitest";
import { repairMode } from "@/journey/repair-mode";

describe("repairMode", () => {
  it("failed는 본문 유무와 무관하게 실패 잡 재실행", () => {
    expect(repairMode({ status: "failed", hasPdf: true })).toBe("rerun_failed");
    expect(repairMode({ status: "failed", hasPdf: false })).toBe("rerun_failed");
  });
  it("메타 미해소는 본문이 있으면 재해소, 없으면 업로드뿐", () => {
    expect(repairMode({ status: "needs_review", hasPdf: true })).toBe("resolve_meta");
    expect(repairMode({ status: "needs_review", hasPdf: false })).toBe("upload_only");
  });
  it("처리 중(본문 없이 기계가 돌리는 중 — 다시 시도 직후 등)은 행동 없는 processing", () => {
    expect(repairMode({ status: "processing", hasPdf: false })).toBe("processing");
  });
});
