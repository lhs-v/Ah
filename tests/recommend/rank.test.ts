/**
 * 순위·묶음(추천 스펙 §3·§5b · 브리프 D) — 순수 함수. 4차원 장난감 벡터로 자리 규칙을 손으로 잴 수 있게 둔다.
 *   중심: A = 앵커 태스크 'Spatial'(축 0) · C = 개념 앵커 'Encoder'(축 1) · T = 주제 '메모리'(축 2, 가중 1.5) · R = 최근 서재(축 1·2 반반, 0.5)
 *   ① 자리 3 + 1 + 1 · ② 못 채운 자리는 활용으로(slotFallback) · ③ 다양성(같은 중심 2·같은 1저자 1) · ④ 이유 문구 · ⑤ 속도 두 갈래 ·
 *   ⑥ 빈 프로필 = 구조 점수만 · ⑦ 제목만 0.8배 · 백분위
 */
import { describe, it, expect } from "vitest";
import { MIN_VELOCITY_INTERVAL_DAYS, percentile, rankCandidates, velocityOf, type RankCandidate } from "@/recommend/rank";
import type { Centroid, InterestProfile } from "@/recommend/types";

const NOW = new Date("2026-10-21T12:00:00Z");
const TZ = "Asia/Seoul";
const WEEKS_PER_YEAR = 365.25 / 7;
const cen = (id: string, kind: Centroid["kind"], label: string, vector: number[], weight: number, at: string | null = null): Centroid =>
  ({ id, kind, label, vector, weight, paperIds: [], seedPaperId: null, at });
const PROFILE: InterestProfile = {
  computedAt: NOW.toISOString(), model: "m", mean: [0, 0, 0, 0],
  centroids: [
    cen("A", "anchor_task", "Spatial", [1, 0, 0, 0], 1),
    cen("C", "anchor_concept", "Encoder", [0, 1, 0, 0], 1),
    cen("T", "topic", "메모리", [0, 0, 1, 0], 1.5, "2026-10-20T03:00:00Z"),
    cen("R", "recent", "최근 서재", [0, 0.5, 0.5, 0], 0.5),
  ],
};
const cand = (s2Id: string, embedding: number[] | null, over: Partial<RankCandidate> = {}): RankCandidate => ({
  s2Id, arxivId: null, title: `T ${s2Id}`, year: 2020, citationCount: 10, prevCitationCount: null, countedAt: null, prevCountedAt: null,
  sources: { kinds: ["gap"], citers: 1, citedBy: 0, seedPaperId: null }, structural: 1, embedding, titleOnly: false, firstAuthor: null, ...over,
});
const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

const E1 = cand("e1", [1, 0.4, 0, 0], { structural: 3, sources: { kinds: ["gap"], citers: 3, citedBy: 0, seedPaperId: null } });
const E2 = cand("e2", [0.4, 1, 0, 0], { structural: 2 }); // 개념 앵커 C 쪽
const E3 = cand("e3", [1, 0.7, 0, 0], { structural: 1 });
const T1 = cand("t1", [0, 0, 1, 0], { structural: 1, year: 2026, sources: { kinds: ["reception"], citers: 0, citedBy: 2, seedPaperId: null } });
const OM = cand("om", [0.6, 0, 0, 0.8], { structural: 0.5 });
const MOM = cand("mom", [0, 0, 0.3, 0.95], { structural: 0.5, year: 2026, citationCount: 100 });

describe("rankCandidates — 자리 3 + 1 + 1", () => {
  it("활용 3(score 상위) → 같은 과제·다른 방법 1 → 흐름 1, position 순", () => {
    const picks = rankCandidates(PROFILE, [E1, E2, E3, T1, OM, MOM], { now: NOW, tz: TZ });
    expect(picks.map((p) => [p.position, p.slot, p.candidate.s2Id])).toEqual([
      [0, "exploit", "t1"], [1, "exploit", "e1"], [2, "exploit", "e2"], [3, "other_method", "om"], [4, "momentum", "mom"],
    ]);
    // score = interest × (0.5 + 0.5·pct(structural)) — 구조 [0.5, 0.5, 1, 1, 2, 3]: t1 pct 0.4 → 1.5 × 0.7
    expect(picks[0].score).toBeCloseTo(1.5 * 0.7, 9);
    expect(picks[1].score).toBeCloseTo((1 / norm([1, 0.4])) * 1, 9);
    expect(picks[0].components).toMatchObject({ interest: 1.5, similarity: 1, centroidId: "T", centroidKind: "topic", centroidLabel: "메모리" });
    // 2묶음 E — /recommend 자리별 지표 재료: 풀 안 백분위(구조 0.4 · 속도는 6편 중 t1이 몇째인가)
    expect(picks[0].components.pctStructural).toBeCloseTo(0.4, 9);
    expect(picks[4].components.pctVelocity).toBe(1); // 흐름 = 속도 최대
    expect(picks[3].components).toMatchObject({ centroidId: "A", taskAffinity: 0.6, methodAffinity: 0 });
    expect(picks.every((p) => p.components.slotFallback === undefined)).toBe(true);
  });

  it("이유 문구 — 앵커·주제(날짜)·다른 방법·흐름, 숫자는 소수 둘째", () => {
    const picks = rankCandidates(PROFILE, [E1, E2, E3, T1, OM, MOM], { now: NOW, tz: TZ });
    const v = 100 / 1 / WEEKS_PER_YEAR; // 앞 관측 없음 — 올해 논문(연수 1)
    expect(picks.map((p) => p.reason)).toEqual([
      "대화 '메모리'(10-20)와 가까움(1.00) · 서재 2편을 인용",
      `앵커 'Spatial'와 가까움(${(1 / norm([1, 0.4])).toFixed(2)}) · 서재 3편이 인용`,
      `앵커 'Encoder'와 가까움(${(1 / norm([0.4, 1])).toFixed(2)}) · 서재 1편이 인용`,
      "같은 과제(앵커 'Spatial')지만 서재의 방법과 멂 · 인용 속도 상위",
      `분야에서 인용이 빨리 느는 논문(주 +${Math.round(v * 100) / 100}) · 관심 유사 ${(0.3 / norm([0.3, 0.95])).toFixed(2)}`,
    ]);
  });

  it("자리를 못 채우면 활용 다음 순위로 메운다 — slot exploit · slotFallback 원래 자리 · 특수 자리를 다 고른 뒤에 메운다", () => {
    const X1 = cand("x1", [0, 1, 0, 0], { structural: 0.5 });
    const X2 = cand("x2", [0, 0.9, 0.1, 0], { structural: 0.5 });
    const picks = rankCandidates(PROFILE, [E1, E2, E3, T1, X1, X2], { now: NOW, tz: TZ });
    expect(picks.map((p) => [p.slot, p.candidate.s2Id, p.components.slotFallback ?? null])).toEqual([
      ["exploit", "t1", null], ["exploit", "e1", null], ["exploit", "e2", null],
      ["exploit", "e3", "other_method"], // e3: 과제 축은 높지만 개념 앵커와도 가깝다(0.57 > 0.82 × 0.5) — 다른 방법이 아니다
      ["exploit", "x1", "momentum"], // 최근 2년 논문이 없다
    ]);
  });

  it("LLM 가점(2묶음 A) — 다른 방법 자리에서 otherApproach면 ×1.5로 앞서고 이유에 접근 한 줄(LLM) · otherApproach false는 가점 없음", () => {
    // OM2는 과제 축이 OM(0.6)보다 낮다(0.5) — 가점이 없으면 OM이 이기고, 가점(×1.5)이 있으면 OM2가 이긴다.
    const OM2 = cand("om2", [0.5, 0, 0, Math.sqrt(0.75)], { structural: 0.5 });
    const only = { now: NOW, tz: TZ, slots: { exploit: 0, otherMethod: 1, momentum: 0 } };
    expect(rankCandidates(PROFILE, [OM, OM2], only).map((p) => p.candidate.s2Id)).toEqual(["om"]);
    const hint = (otherApproach: boolean) => ({ otherApproach, approach: "서재는 FOA 인코더 병렬 — 이 논문은 바이노럴 end-to-end", centroidId: "A", at: NOW.toISOString() });
    const [p] = rankCandidates(PROFILE, [OM, { ...OM2, llmHint: hint(true) }], only);
    expect(p.candidate.s2Id).toBe("om2");
    expect(p.reason).toBe("같은 과제(앵커 'Spatial')지만 서재의 방법과 멂 · 서재는 FOA 인코더 병렬 — 이 논문은 바이노럴 end-to-end(LLM) · 인용 속도 상위");
    expect(p.components.llmApproach).toBe("서재는 FOA 인코더 병렬 — 이 논문은 바이노럴 end-to-end");
    const [q] = rankCandidates(PROFILE, [OM, { ...OM2, llmHint: hint(false) }], only);
    expect(q.candidate.s2Id).toBe("om");
    expect(q.components.llmApproach).toBeUndefined();
  });

  it("다양성 — 같은 중심은 두 편까지", () => {
    const E5 = cand("e5", [1, 0.5, 0, 0], { structural: 2 });
    const X1 = cand("x1", [0, 1, 0, 0], { structural: 0.5 });
    const picks = rankCandidates(PROFILE, [E1, E5, E3, X1], { now: NOW, slots: { exploit: 3, otherMethod: 0, momentum: 0 } });
    expect(picks.map((p) => p.candidate.s2Id)).toEqual(["e1", "e5", "x1"]); // e3(앵커 A 셋째)는 x1보다 점수가 높아도 빠진다
    expect(picks.map((p) => p.components.centroidId)).toEqual(["A", "A", "C"]);
  });

  it("다양성 — 같은 1저자는 한 편만", () => {
    const picks = rankCandidates(PROFILE, [{ ...E1, firstAuthor: "Kim" }, { ...E3, firstAuthor: "Kim" }, cand("e6", [1, 0.9, 0, 0]), T1], {
      now: NOW, slots: { exploit: 3, otherMethod: 0, momentum: 0 },
    });
    // 구조 [1, 1, 1, 3] — e1(Kim) → t1 → e3(Kim)은 1저자로 막혀 e6
    expect(picks.map((p) => p.candidate.s2Id)).toEqual(["e1", "t1", "e6"]);
  });

  it("관심 0인 후보는 활용으로 뽑지 않는다 · 임베딩 없는 후보는 순위 밖", () => {
    const far = cand("far", [-1, -1, -1, 0]);
    const noVec = cand("novec", null, { structural: 9 });
    expect(rankCandidates(PROFILE, [far, noVec], { now: NOW })).toEqual([]);
  });

  it("제목만 임베딩한 후보는 관심 0.8배", () => {
    const [p] = rankCandidates(PROFILE, [{ ...T1, titleOnly: true }], { now: NOW, slots: { exploit: 1, otherMethod: 0, momentum: 0 } });
    expect(p.components.interest).toBeCloseTo(1.5 * 0.8, 9);
    expect(p.components.titleOnly).toBe(true);
  });

  it("빈 프로필 — 구조 점수만, 다섯 자리 모두 활용(둘은 slotFallback) · 이유 '관심 모델 없음'", () => {
    const empty: InterestProfile = { computedAt: NOW.toISOString(), model: "m", mean: [], centroids: [] };
    const picks = rankCandidates(empty, [E1, E2, E3, T1, OM, MOM, cand("nov", null, { structural: 0 })], { now: NOW });
    expect(picks.map((p) => [p.candidate.s2Id, p.components.slotFallback ?? null])).toEqual([
      ["e1", null], ["e2", null], ["e3", null], ["t1", "other_method"], ["mom", "momentum"],
    ]);
    expect(picks[0].reason).toBe("관심 모델 없음 · 서재 3편이 인용");
    expect(picks[0].score).toBeCloseTo(1, 9);
  });
});

describe("velocityOf — 두 갈래", () => {
  it("앞 관측이 있으면 두 관측의 차 / 주 수", () => {
    const counted = NOW;
    const prev = new Date(NOW.getTime() - 14 * 86_400_000);
    expect(velocityOf({ citationCount: 120, prevCitationCount: 100, countedAt: counted, prevCountedAt: prev, year: 2020 }, NOW)).toBeCloseTo(10, 9);
  });
  it("두 관측이 6일 미만이면 믿지 않고 연평균으로(2026-10-21 실사고: 1.7시간 간격·원천이 다른 두 값으로 주 +11,910)", () => {
    expect(MIN_VELOCITY_INTERVAL_DAYS).toBe(6);
    const prev = new Date(NOW.getTime() - 1.7 * 3_600_000);
    expect(velocityOf({ citationCount: 1160, prevCitationCount: 1037, countedAt: NOW, prevCountedAt: prev, year: 2025 }, NOW)).toBeCloseTo(1160 / 1 / WEEKS_PER_YEAR, 9);
    const sixDays = new Date(NOW.getTime() - 6 * 86_400_000);
    expect(velocityOf({ citationCount: 1160, prevCitationCount: 1100, countedAt: NOW, prevCountedAt: sixDays, year: 2025 }, NOW)).toBeCloseTo(60 / (6 / 7), 9);
  });
  it("없으면 연평균을 주로 — citation_count / max(1, 연수) / 연당 주 수 · 인용 수나 연도가 없으면 null", () => {
    expect(velocityOf({ citationCount: 52, prevCitationCount: null, countedAt: null, prevCountedAt: null, year: 2024 }, NOW)).toBeCloseTo(52 / 2 / WEEKS_PER_YEAR, 9);
    expect(velocityOf({ citationCount: 52, prevCitationCount: null, countedAt: null, prevCountedAt: null, year: 2026 }, NOW)).toBeCloseTo(52 / WEEKS_PER_YEAR, 9);
    expect(velocityOf({ citationCount: null, prevCitationCount: 1, countedAt: NOW, prevCountedAt: NOW, year: 2024 }, NOW)).toBeNull();
    expect(velocityOf({ citationCount: 5, prevCitationCount: null, countedAt: null, prevCountedAt: null, year: null }, NOW)).toBeNull();
    // 같은 시각의 두 관측은 앞 관측으로 치지 않는다(간격 0)
    expect(velocityOf({ citationCount: 5, prevCitationCount: 4, countedAt: NOW, prevCountedAt: NOW, year: 2025 }, NOW)).toBeCloseTo(5 / WEEKS_PER_YEAR, 9);
  });
});

describe("percentile", () => {
  it("작은 값의 비율 · 하나면 1 · null은 0", () => {
    expect(percentile([1, 2, 3, 4, 5], 1)).toBe(0);
    expect(percentile([1, 2, 3, 4, 5], 5)).toBe(1);
    expect(percentile([1, 2, 2, 3], 2)).toBeCloseTo(1 / 3, 9);
    expect(percentile([7], 7)).toBe(1);
    expect(percentile([1, 2], null)).toBe(0);
  });
});
