/**
 * 한 편 모드 키 판정(스펙 §6.1) — 순수부(입력 포커스 가드 + 키 표)만 핀한다.
 * 훅 자체는 window 이벤트 배선 3줄이라 node 환경에서 재현하지 않는다(command-palette와 같은 판단).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { journeyKeyAction, runDeckKey } from "@/app/journey/journey-keys";
import { confirmStepKey } from "@/app/venues/confirm/confirm-keys";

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

describe("runDeckKey — 덱 공용 키(감사 B5 A110: /inbox·/reconcile·/venues/confirm이 같은 useDeckKeys)", () => {
  const make = (active = true, withButton = true, withExit = true) => {
    const calls: string[] = [];
    const opts = {
      active,
      onNext: () => calls.push("next"),
      onPrev: () => calls.push("prev"),
      primaryRef: { current: withButton ? { click: () => calls.push("click") } : null },
      onExit: withExit ? () => calls.push("exit") : undefined,
    };
    return { calls, opts };
  };

  it("활성 덱: j/k는 커서, Enter는 기본 판단 버튼 클릭, Esc는 나가기", () => {
    const { calls, opts } = make();
    expect(runDeckKey("next", opts)).toBe(true);
    expect(runDeckKey("prev", opts)).toBe(true);
    expect(runDeckKey("confirm", opts)).toBe(true);
    expect(runDeckKey("exit", opts)).toBe(true);
    expect(calls).toEqual(["next", "prev", "click", "exit"]);
  });

  it("비활성 덱(목록 모드·빈 덱·두 덱 중 다른 쪽)은 아무 일도 하지 않는다", () => {
    const { calls, opts } = make(false);
    for (const a of ["next", "prev", "confirm", "exit"] as const) expect(runDeckKey(a, opts)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("기본 버튼이 없는 카드에서 Enter, 나가기가 없는 덱에서 Esc는 처리하지 않는다", () => {
    const { calls, opts } = make(true, false, false);
    expect(runDeckKey("confirm", opts)).toBe(false);
    expect(runDeckKey("exit", opts)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("두 덱이 이 훅을 부르고, 인박스 무대는 같은 입력 포커스·수정키 규칙을 쓴다(소스 핀)", () => {
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", p), "utf8");
    for (const f of ["inbox/journey-queue-client.tsx", "venues/confirm/page.tsx"]) {
      expect(read(f)).toContain("useDeckKeys(");
    }
    // 인용 확인 덱(구 /reconcile)은 2026-10-04 인박스 무대로 옮겼다 — 키 표는 다르고(h/l·1~4·u) 포커스 규칙은 한 벌.
    const stage = read("inbox/inbox-stage-logic.ts");
    expect(stage).toContain("keyBelongsToTarget(e.key, e.target)");
    expect(stage).toContain("hasCommandModifier(e)");
  });
});

describe("confirmStepKey — /venues/confirm 확인 단계 연도 입력(감사 B5 리뷰)", () => {
  it("Enter = 확정 · Esc = 취소 · IME 조합 중·그 밖 키는 무시", () => {
    expect(confirmStepKey("Enter", false)).toBe("confirm");
    expect(confirmStepKey("Escape", false)).toBe("cancel");
    expect(confirmStepKey("Enter", true)).toBeNull();
    expect(confirmStepKey("2", false)).toBeNull();
  });
  it("확인 단계 입력이 이 판정을 onKeyDown으로 쓴다(덱 공용 키는 입력 포커스를 무시하므로)", () => {
    expect(fs.readFileSync(path.join(process.cwd(), "src/app/venues/confirm/page.tsx"), "utf8"))
      .toContain("confirmStepKey(e.key, e.nativeEvent.isComposing)");
  });
});
