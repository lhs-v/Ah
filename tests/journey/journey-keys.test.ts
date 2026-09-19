/**
 * 한 편 모드 키 판정(스펙 §6.1) — 순수부(입력 포커스 가드 + 키 표)만 핀한다.
 * 훅 자체는 window 이벤트 배선 3줄이라 node 환경에서 재현하지 않는다(command-palette와 같은 판단).
 */
import { describe, it, expect } from "vitest";
import { journeyKeyAction } from "@/app/journey/journey-keys";

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra });

describe("journeyKeyAction", () => {
  it("j/k/Enter/Esc를 행동으로 옮긴다", () => {
    expect(journeyKeyAction("j", el("DIV"))).toBe("next");
    expect(journeyKeyAction("k", el("DIV"))).toBe("prev");
    expect(journeyKeyAction("Enter", el("DIV"))).toBe("confirm");
    expect(journeyKeyAction("Escape", el("DIV"))).toBe("exit");
    expect(journeyKeyAction("x", el("DIV"))).toBeNull();
  });

  it("입력·textarea·contenteditable 포커스 중에는 전부 무시한다(타이핑을 훔치지 않는다)", () => {
    for (const target of [el("INPUT"), el("TEXTAREA"), el("SELECT"), el("DIV", { isContentEditable: true })]) {
      expect(journeyKeyAction("j", target)).toBeNull();
      expect(journeyKeyAction("Enter", target)).toBeNull();
      expect(journeyKeyAction("Escape", target)).toBeNull();
    }
  });

  it("target이 없으면(문서 자체 포커스) 정상 처리한다", () => {
    expect(journeyKeyAction("j", null)).toBe("next");
  });
});
