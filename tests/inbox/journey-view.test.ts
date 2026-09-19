/**
 * /inbox 화면 모드 해석(스펙 §6.1 · D-T4-4) — 순수 판정.
 * 잡는 계약: ?paper=<id>는 **한 편 모드**다(기존 링크 계약 — paper-next-action.ts가 생산한다).
 * 서버 page는 이 판정이 고른 논문 **하나만** loadJourneyCardData한다(목록 N편 전량 로드 금지).
 */
import { describe, it, expect } from "vitest";
import { resolveJourneyView, reconcileDoneIds, nextFocusAfterDone } from "@/app/inbox/journey-view";

const items = [
  { paperId: "p1", title: "A", stage: "repair" as const, createdAt: new Date("2026-09-01") },
  { paperId: "p2", title: "B", stage: "classify" as const, createdAt: new Date("2026-09-02") },
];

describe("resolveJourneyView", () => {
  it("파라미터 없음 → 목록, 첫 항목이 펼쳐진다", () => {
    expect(resolveJourneyView({}, items)).toEqual({ mode: "list", expandedPaperId: "p1" });
  });

  it("빈 큐면 펼칠 것도 없다", () => {
    expect(resolveJourneyView({}, [])).toEqual({ mode: "list", expandedPaperId: null });
  });

  it("?expand=<id> → 그 항목만 펼친 목록", () => {
    expect(resolveJourneyView({ expand: "p2" }, items)).toEqual({ mode: "list", expandedPaperId: "p2" });
  });

  it("?paper=<id> → 그 논문 한 편 모드(기존 링크 계약)", () => {
    expect(resolveJourneyView({ paper: "p2" }, items)).toEqual({ mode: "focus", paperId: "p2", index: 1 });
  });

  it("?paper=<큐에 없는 id> → 그래도 한 편 모드(카드가 done이면 카드가 스스로 비운다), index는 -1", () => {
    expect(resolveJourneyView({ paper: "zz" }, items)).toEqual({ mode: "focus", paperId: "zz", index: -1 });
  });

  it("?mode=focus → 첫 항목부터 한 편 모드, 빈 큐면 목록으로", () => {
    expect(resolveJourneyView({ mode: "focus" }, items)).toEqual({ mode: "focus", paperId: "p1", index: 0 });
    expect(resolveJourneyView({ mode: "focus" }, [])).toEqual({ mode: "list", expandedPaperId: null });
  });
});

/**
 * 낙관 제거 화해(리뷰 라운드 1 — Important 1). 처리 결과의 두 갈래(§6.1)를 둘 다 화면에서 실현한다:
 * 큐에서 사라졌으면 끝난 것이고, **여전히 있으면 다음 단계로 전진한 것**이라 감추면 안 된다.
 */
describe("reconcileDoneIds", () => {
  it("서버 재조회분에 여전히 있는 논문은 감춤에서 푼다(단계만 전진한 논문)", () => {
    // p1은 복구를 끝냈지만 confirm_meta로 전진해 큐에 남아 있다 — 계속 감추면 영구히 증발한다.
    expect(reconcileDoneIds(["p1"], items)).toEqual([]);
  });

  it("큐에서 사라진 논문은 감춤에 남긴다(재조회가 늦은 렌더의 깜빡임 방지)", () => {
    expect(reconcileDoneIds(["gone"], items)).toEqual(["gone"]);
  });

  it("섞여 있으면 전진한 것만 푼다", () => {
    expect(reconcileDoneIds(["p2", "gone"], items)).toEqual(["gone"]);
  });

  it("빈 큐면 전부 남는다(전부 끝났다는 뜻)", () => {
    expect(reconcileDoneIds(["p1", "p2"], [])).toEqual(["p1", "p2"]);
  });
});

/**
 * 한 편 모드 연속 처리(리뷰 라운드 1 — Important 2). 끝난 논문은 큐에서 빠져 뒤가 당겨지므로
 * **같은 자리**가 곧 다음 편이다.
 */
describe("nextFocusAfterDone", () => {
  it("같은 자리에 들어온 다음 편으로 간다", () => {
    // 처리 전 0번이던 논문이 빠져 p2가 0번으로 당겨졌다.
    expect(nextFocusAfterDone([{ paperId: "p2" }], 0)).toBe("p2");
  });

  it("마지막 편이었으면 그 앞으로 간다", () => {
    expect(nextFocusAfterDone([{ paperId: "p1" }], 1)).toBe("p1");
  });

  it("큐가 비면 null(호출부가 목록으로 보낸다)", () => {
    expect(nextFocusAfterDone([], 0)).toBeNull();
  });

  it("큐 밖 논문(index -1)이었으면 null", () => {
    expect(nextFocusAfterDone(items, -1)).toBeNull();
  });

  it("전진한 논문은 같은 자리에 남아 그 id가 그대로 나온다(새 단계 카드로 이어진다)", () => {
    expect(nextFocusAfterDone(items, 0)).toBe("p1");
  });
});
