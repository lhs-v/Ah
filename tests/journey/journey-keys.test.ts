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

  it("버튼·링크 포커스 중 Enter는 그 요소의 기본 동작에 맡긴다 — [맞음]을 대신 누르지 않는다(audit A28)", () => {
    for (const target of [el("BUTTON"), el("A"), el("button"), el("a")]) {
      expect(journeyKeyAction("Enter", target)).toBeNull();
      // j/k/Esc는 버튼이 쓰지 않는 키라 그대로 통한다(마우스 클릭 뒤 포커스가 버튼에 남아도 이동은 된다).
      expect(journeyKeyAction("j", target)).toBe("next");
      expect(journeyKeyAction("Escape", target)).toBe("exit");
    }
  });

  it("target이 없으면(문서 자체 포커스) 정상 처리한다", () => {
    expect(journeyKeyAction("j", null)).toBe("next");
  });
});
