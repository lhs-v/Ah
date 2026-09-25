// [+ 수집] 응답 → 상태(audit A29): queued·exists 밖에서는 idle로 되돌아와야 한다(구: "queued"에 남아 영구 비활성).
import { describe, expect, it } from "vitest";
import { collectOutcome } from "@/app/collect-button";

describe("collectOutcome", () => {
  it("queued·exists는 그 상태와 paperId", () => {
    expect(collectOutcome({ result: "queued", paperId: "p1" })).toEqual({ state: "queued", paperId: "p1", note: null });
    expect(collectOutcome({ result: "exists", paperId: "p2" })).toEqual({ state: "exists", paperId: "p2", note: null });
  });

  it("not_collectable(400)은 idle + 사유 — 다시 누를 수 있다", () => {
    const out = collectOutcome({ result: "not_collectable" });
    expect(out.state).toBe("idle");
    expect(out.note).toMatch(/PDF/);
  });

  it("오류 본문({error})·깨진 본문도 idle + 사유", () => {
    expect(collectOutcome({ error: "boom" })).toEqual({ state: "idle", paperId: null, note: "수집 실패 — boom" });
    expect(collectOutcome(null).state).toBe("idle");
    expect(collectOutcome(null).note).toBeTruthy();
  });
});
