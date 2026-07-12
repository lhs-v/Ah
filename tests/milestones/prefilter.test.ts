import { describe, it, expect } from "vitest";
import { prefilter, type ProposalHistoryItem } from "@/milestones/prefilter";
import type { PaperSignal } from "@/milestones/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, lane: "기타", ...over,
  };
}
function hist(over: Partial<ProposalHistoryItem>): ProposalHistoryItem {
  return { paperId: null, action: "promote", status: "rejected", evidence: {}, createdAt: new Date(), ...over };
}

describe("prefilter", () => {
  it("비이정표 신호 상위 15가 승격 후보가 된다 (상한 20)", () => {
    const signals = Array.from({ length: 30 }, (_, i) => sig({ id: `p${i}`, degree: 30 - i }));
    const { promote } = prefilter(signals, []);
    expect(promote.length).toBeLessThanOrEqual(20);
    expect(promote.map((s) => s.id)).toContain("p0"); // 최고 신호
    expect(promote.map((s) => s.id)).not.toContain("p29"); // 최저 신호
  });

  it("award/direction 논문은 전역 상위(15) 밖이어도 보충 슬롯(phase 3)으로 들어간다", () => {
    // 16 strong: phase1이 s0·s1, phase2가 15까지 채움 → s15(전역 16위)는 탈락.
    // award-weak(전역 최하위)는 phase 3 보충으로만 진입 가능 — 이 테스트가 phase 3를 실제로 발화시킨다.
    const strong = Array.from({ length: 16 }, (_, i) => sig({ id: `s${i}`, degree: 100 - i, lane: "NLP·LLM" }));
    const awardWeak = sig({ id: "award-weak", degree: 1, corpusAxis: "award", lane: "NLP·LLM" });
    const impactWeak = sig({ id: "impact-weak", degree: 1, corpusAxis: "impact", lane: "NLP·LLM" });
    const { promote } = prefilter([...strong, awardWeak, impactWeak], []);
    const ids = promote.map((s) => s.id);
    expect(ids).toContain("award-weak"); // phase 3 보충
    expect(ids).not.toContain("impact-weak"); // impact는 보충 대상 아님
    expect(ids).not.toContain("s15"); // 전역 16위는 phase 2 상한(15)에서 탈락 — 상한이 실제로 작동
    expect(promote.length).toBeLessThanOrEqual(20);
  });

  it("현 이정표 중 신호가 전체 중앙값 미만이면 강등 후보다", () => {
    const signals = [
      sig({ id: "m-weak", isMilestone: true, degree: 1 }),
      sig({ id: "m-strong", isMilestone: true, degree: 100 }),
      sig({ id: "a", degree: 50 }),
      sig({ id: "b", degree: 60 }),
      sig({ id: "c", degree: 70 }),
    ];
    const { demote } = prefilter(signals, []);
    expect(demote.map((s) => s.id)).toEqual(["m-weak"]);
  });

  it("pending 제안이 있는 논문은 같은 action 후보에서 제외된다", () => {
    const signals = [sig({ id: "p1", degree: 100 })];
    const history = [hist({ paperId: "p1", action: "promote", status: "pending" })];
    const { promote } = prefilter(signals, history);
    expect(promote).toHaveLength(0);
  });

  it("재제안 가드: 거절 시점 대비 승격은 +50% 증가해야 재후보가 된다", () => {
    const rejected = hist({
      paperId: "p1", action: "promote", status: "rejected",
      evidence: { degree: 10, reception: 10 }, // then = 20
    });
    // now = 25 → (25-20)/20 = 0.25 < 0.5 → 차단
    expect(prefilter([sig({ id: "p1", degree: 25 })], [rejected]).promote).toHaveLength(0);
    // now = 30 → (30-20)/20 = 0.5 → 통과
    expect(prefilter([sig({ id: "p1", degree: 30 })], [rejected]).promote).toHaveLength(1);
  });

  it("재제안 가드: 강등은 감소 방향으로 50% 변해야 한다", () => {
    const rejected = hist({
      paperId: "m1", action: "demote", status: "rejected",
      evidence: { degree: 20, reception: 0 }, // then = 20
    });
    const others = [sig({ id: "a", degree: 50 }), sig({ id: "b", degree: 60 }), sig({ id: "c", degree: 70 })];
    // now = 15 → (20-15)/20 = 0.25 → 차단 (중앙값 미만이어도)
    expect(prefilter([sig({ id: "m1", isMilestone: true, degree: 15 }), ...others], [rejected]).demote).toHaveLength(0);
    // now = 10 → (20-10)/20 = 0.5 → 통과
    expect(prefilter([sig({ id: "m1", isMilestone: true, degree: 10 }), ...others], [rejected]).demote).toHaveLength(1);
  });

  it("가장 최근 거절만 가드 기준이 된다", () => {
    const older = hist({ paperId: "p1", action: "promote", status: "rejected", evidence: { degree: 100, reception: 0 }, createdAt: new Date("2026-01-01") });
    const newer = hist({ paperId: "p1", action: "promote", status: "rejected", evidence: { degree: 10, reception: 0 }, createdAt: new Date("2026-06-01") });
    // newer 기준 then=10, now=15 → 0.5 → 통과 (older 기준이면 차단됐을 것)
    expect(prefilter([sig({ id: "p1", degree: 15 })], [older, newer]).promote).toHaveLength(1);
  });

  it("거절된 add 행(evidence에 신호 없음)은 promote/demote 가드에 영향을 주지 않는다", () => {
    // add 행은 같은 테이블을 공유하지만 action이 달라 가드 필터에서 제외된다 — 그 불변식을 고정
    const rejectedAdd = hist({ paperId: "p1", action: "add", status: "rejected", evidence: { arxivId: "2401.00001", title: "X", year: 2024 } });
    expect(prefilter([sig({ id: "p1", degree: 100 })], [rejectedAdd]).promote).toHaveLength(1);
  });

  it("거절 시점 신호가 0이면 max(then,1) 분모로 나눈다 — now≥1이면 통과, now=0이면 차단", () => {
    const rejectedAtZero = hist({ paperId: "p1", action: "promote", status: "rejected", evidence: { degree: 0, reception: 0 } });
    expect(prefilter([sig({ id: "p1", degree: 1 })], [rejectedAtZero]).promote).toHaveLength(1); // (1-0)/1 = 1 ≥ 0.5
    expect(prefilter([sig({ id: "p1", degree: 0 })], [rejectedAtZero]).promote).toHaveLength(0); // 0/1 = 0
  });

  it("레인 쿼터: 소수 레인의 상위 후보가 거대 레인에 밀려나지 않는다", () => {
    const llm = Array.from({ length: 30 }, (_, i) => sig({ id: `l${i}`, degree: 100 - i, lane: "NLP·LLM" }));
    const vision = [sig({ id: "resnet", degree: 3, lane: "Vision" }), sig({ id: "v2", degree: 2, lane: "Vision" })];
    const { promote } = prefilter([...llm, ...vision], []);
    expect(promote.map((s) => s.id)).toContain("resnet");
    expect(promote.map((s) => s.id)).toContain("v2");
    expect(promote.length).toBeLessThanOrEqual(20);
  });
});
