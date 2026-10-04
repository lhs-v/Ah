/**
 * 키 입력 포커스·수정키 규칙(src/app/journey/journey-keys.ts) — 인박스 무대 키(inbox-stage-logic stageKeyAction)가 쓰는 한 벌.
 * 무대 키 표 자체는 tests/inbox/stage-logic.test.ts가, 출처 확정 카드 확인 단계 키는 아래 confirmStepKey가 핀한다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { hasCommandModifier, keyBelongsToTarget } from "@/app/journey/journey-keys";
import { confirmStepKey } from "@/app/inbox/confirm-keys";

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra });

describe("keyBelongsToTarget", () => {
  it("입력·textarea·select·contenteditable 포커스 중에는 모든 키가 그 대상의 것이다(타이핑을 훔치지 않는다)", () => {
    for (const target of [el("INPUT"), el("TEXTAREA"), el("SELECT"), el("DIV", { isContentEditable: true })]) {
      for (const k of ["j", "1", "Enter", "Escape"]) expect(keyBelongsToTarget(k, target)).toBe(true);
    }
  });

  it("버튼·링크 포커스 중 Enter는 그 요소의 기본 동작에 맡긴다 — [맞음]을 대신 누르지 않는다(audit A28)", () => {
    for (const target of [el("BUTTON"), el("A"), el("button"), el("a")]) {
      expect(keyBelongsToTarget("Enter", target)).toBe(true);
      // j/k/Esc는 버튼이 쓰지 않는 키라 그대로 통한다(마우스 클릭 뒤 포커스가 버튼에 남아도 이동은 된다).
      expect(keyBelongsToTarget("j", target)).toBe(false);
      expect(keyBelongsToTarget("Escape", target)).toBe(false);
    }
  });

  it("일반 요소·target 없음(문서 자체 포커스)은 무대가 받는다", () => {
    expect(keyBelongsToTarget("Enter", el("DIV"))).toBe(false);
    expect(keyBelongsToTarget("j", null)).toBe(false);
  });
});

describe("hasCommandModifier", () => {
  it("⌘·Ctrl·Alt 중 하나라도 있으면 전역 단축키의 몫", () => {
    expect(hasCommandModifier({ metaKey: true })).toBe(true);
    expect(hasCommandModifier({ ctrlKey: true })).toBe(true);
    expect(hasCommandModifier({ altKey: true })).toBe(true);
    expect(hasCommandModifier({})).toBe(false);
  });

  it("인박스 무대가 두 규칙을 쓴다(소스 핀)", () => {
    const stage = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/inbox-stage-logic.ts"), "utf8");
    expect(stage).toContain("keyBelongsToTarget(e.key, e.target)");
    expect(stage).toContain("hasCommandModifier(e)");
  });
});

describe("confirmStepKey — 출처 확정 카드 확인 단계 연도 입력(감사 B5 리뷰 · 2026-10-04 인박스로 옮김)", () => {
  it("Enter = 확정 · Esc = 취소 · IME 조합 중·그 밖 키는 무시", () => {
    expect(confirmStepKey("Enter", false)).toBe("confirm");
    expect(confirmStepKey("Escape", false)).toBe("cancel");
    expect(confirmStepKey("Enter", true)).toBeNull();
    expect(confirmStepKey("2", false)).toBeNull();
  });
  it("자동 반복은 무시 — Enter를 누르고 있어도 연도 없이 확정되지 않는다(최종 리뷰 F2)", () => {
    expect(confirmStepKey("Enter", false, true)).toBeNull();
    expect(confirmStepKey("Escape", false, true)).toBeNull();
    expect(confirmStepKey("Enter", false, false)).toBe("confirm");
  });
  it("확인 단계 입력이 이 판정을 onKeyDown으로 쓴다(무대 키는 입력 포커스를 무시하므로) — 반복 표지까지 넘긴다", () => {
    expect(fs.readFileSync(path.join(process.cwd(), "src/app/inbox/venue-card.tsx"), "utf8"))
      .toContain("confirmStepKey(e.key, e.nativeEvent.isComposing, e.repeat)");
  });
});
