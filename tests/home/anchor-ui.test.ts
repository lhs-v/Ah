/**
 * 앵커 토글의 순수층(앵커 묶음 §3 엔티티 페이지 토글) — 서버가 props를 계산하고(listAnchors 행 → 상태 3),
 * 클라가 같은 규칙으로 라벨·비활성·안내를 고른다. 캔버스·fetch 없음.
 */
import { describe, it, expect } from "vitest";
import { ANCHOR_MAX } from "@/anchors/vocab";
import { ANCHOR_FULL_HINT, anchorErrorText, anchorToggleProps, anchorToggleView } from "@/app/anchor-ui";

const row = (i: number, kind: "method" | "task" = "task") =>
  ({ id: `a${i}`, kind, entityId: `e${i}` });

describe("anchorToggleProps — listAnchors 행 → 토글 상태", () => {
  it("이 엔티티의 앵커 행이 있으면 anchorId · kind까지 같아야 같은 앵커다(같은 uuid의 다른 kind는 남)", () => {
    const rows = [row(1, "method"), { id: "a2", kind: "task" as const, entityId: "e1" }];
    expect(anchorToggleProps(rows, "method", "e1")).toEqual({ kind: "method", entityId: "e1", anchorId: "a1", full: false });
    expect(anchorToggleProps(rows, "task", "e9")).toEqual({ kind: "task", entityId: "e9", anchorId: null, full: false });
  });
  it(`행이 ${ANCHOR_MAX}개면 full`, () => {
    const rows = Array.from({ length: ANCHOR_MAX }, (_, i) => row(i));
    expect(anchorToggleProps(rows, "task", "zz").full).toBe(true);
    expect(anchorToggleProps(rows.slice(1), "task", "zz").full).toBe(false);
  });
});

describe("anchorToggleView — 상태 3", () => {
  it("앵커 아님·여유 → 올리기(활성·안내 없음)", () => {
    expect(anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: false }))
      .toEqual({ action: "add", label: "앵커로 올리기", disabled: false, hint: null });
  });
  it("앵커임 → 내리기(full이어도 활성)", () => {
    expect(anchorToggleView({ kind: "method", entityId: "e", anchorId: "a1", full: true }))
      .toEqual({ action: "remove", label: "앵커에서 내리기", disabled: false, hint: null });
  });
  it("앵커 아님·full → 올리기 비활성 + /graph 안내", () => {
    const v = anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: true });
    expect(v).toEqual({ action: "add", label: "앵커로 올리기", disabled: true, hint: ANCHOR_FULL_HINT });
    expect(ANCHOR_FULL_HINT).toBe(`앵커 ${ANCHOR_MAX}개 — /graph 범례에서 하나 내리세요`);
  });
});

describe("anchorErrorText — API 코드 → 사람 말", () => {
  it("limit·duplicate·not_found는 고정 문구, 그 밖은 그대로", () => {
    expect(anchorErrorText("limit")).toBe(ANCHOR_FULL_HINT);
    expect(anchorErrorText("duplicate")).toBe("이미 앵커입니다");
    expect(anchorErrorText("not_found")).toBe("대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다");
    expect(anchorErrorText("요청 실패 (HTTP 500)")).toBe("요청 실패 (HTTP 500)");
  });
});
