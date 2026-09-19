/**
 * /inbox 화면 모드 해석(스펙 §6.1 · D-T4-4) — 순수 판정.
 * 잡는 계약: ?paper=<id>는 **한 편 모드**다(기존 링크 계약 — paper-next-action.ts가 생산한다).
 * 서버 page는 이 판정이 고른 논문 **하나만** loadJourneyCardData한다(목록 N편 전량 로드 금지).
 */
import { describe, it, expect } from "vitest";
import { resolveJourneyView } from "@/app/inbox/journey-view";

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
