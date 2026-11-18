/**
 * 앵커 점검(src/anchors/review.ts — 앵커 관리 페이지의 재료) · 별 카드의 앵커 맞춤(src/anchors/load.ts fitOf).
 * 군집 탭을 걷으며 그 보기만의 정보(두 앵커 사이 · 잔여 구성)를 옮긴 자리다(지도 보기 구조 2026-11-18 §4.4).
 */
import { describe, it, expect } from "vitest";
import { anchorReview } from "@/anchors/review";
import { fitOf } from "@/anchors/load";
import type { AssignOutput, PaperAssignment } from "@/anchors/assign";
import { AMBIGUOUS_MARGIN } from "@/anchors/vocab";

const stat = (id: string, name: string, position: number) =>
  ({ id, name, slug: id, kind: "task" as const, position, hue: "#000", count: 0, ambiguous: 0, noMaterial: false });
const ANCHORS = [stat("ag", "Agents", 0), stat("am", "Agent Memory", 1), stat("rs", "Reasoning", 2)];
const pa = (top: number | null, second: number | null, margin: number, residual: boolean): PaperAssignment =>
  ({ anchorId: residual || top == null ? null : ANCHORS[top].id, top, second, sims: [], margin, residual });

function assignOf(rows: Record<string, PaperAssignment>): Pick<AssignOutput, "byPaper" | "anchors" | "residualIds"> {
  return {
    byPaper: new Map(Object.entries(rows)), anchors: ANCHORS,
    residualIds: Object.entries(rows).filter(([, a]) => a.residual).map(([id]) => id).sort(),
  };
}

describe("anchorReview — 잔여 구성(주 태스크별)", () => {
  it("잔여 논문을 주 태스크로 센다 — 많은 순 · 같으면 이름 · 주 태스크 없음은 같은 수에서 뒤", () => {
    const a = assignOf({
      r1: pa(2, 0, 0.01, true), r2: pa(2, 0, 0.01, true), r3: pa(0, 1, 0.3, true), r4: pa(null, null, 0, true), r5: pa(0, 1, 0.2, true),
      x1: pa(0, 1, 0.3, false),
    });
    const primaryTask = new Map([
      ["r1", { slug: "speaker-diarization", name: "Speaker Diarization" }], ["r2", { slug: "speaker-diarization", name: "Speaker Diarization" }],
      ["r3", { slug: "asr", name: "Automatic Speech Recognition" }], ["x1", { slug: "asr", name: "Automatic Speech Recognition" }],
    ]);
    const { residualByTask } = anchorReview({ assign: a, primaryTask, papers: new Map() });
    expect(residualByTask).toEqual([
      { slug: "speaker-diarization", name: "Speaker Diarization", count: 2 },
      { slug: null, name: null, count: 2 }, // r4·r5 — 주 태스크 없음(같은 2편이면 이름 있는 줄 뒤)
      { slug: "asr", name: "Automatic Speech Recognition", count: 1 }, // 소속 논문 x1은 세지 않는다
    ]);
    expect(residualByTask.reduce((n, r) => n + r.count, 0)).toBe(a.residualIds.length); // 머리의 "잔여 N편"과 같은 셈
  });
});

describe("anchorReview — 애매한 별(두 앵커 사이)", () => {
  it("소속 논문 중 1·2순위 차가 AMBIGUOUS_MARGIN 미만 — 쌍(방향 없음)마다 묶는다 · 큰 묶음 먼저 · 쌍 안은 연도순", () => {
    const m = AMBIGUOUS_MARGIN / 2;
    const a = assignOf({
      p1: pa(0, 1, m, false), p2: pa(1, 0, m, false), p3: pa(1, 0, m, false), // Agents · Agent Memory(방향 무관) 3편
      p4: pa(2, 0, m, false), // Agents · Reasoning 1편
      p5: pa(0, 1, AMBIGUOUS_MARGIN, false), // 경계 — 애매가 아니다
      p6: pa(0, 1, m, true), // 잔여는 애매로 세지 않는다
      p7: pa(0, null, 0.3, false), // 2순위 없음
    });
    const papers = new Map([
      ["p1", { title: "Zeta", year: 2024 }], ["p2", { title: "Alpha", year: 2025 }], ["p3", { title: "Beta", year: 2023 }], ["p4", { title: "Gamma", year: null }],
    ]);
    const { between } = anchorReview({ assign: a, primaryTask: new Map(), papers });
    expect(between.map((g) => [g.a, g.b, g.papers.map((p) => p.id)])).toEqual([
      ["ag", "am", ["p3", "p1", "p2"]], // 색 순서로 앞(Agents) · 뒤(Agent Memory)
      ["ag", "rs", ["p4"]],
    ]);
  });
});

describe("fitOf — 별 카드의 앵커 맞춤 한 줄 재료", () => {
  it("두 앵커 사이 = 소속 논문 ∧ margin < AMBIGUOUS_MARGIN → 2순위 앵커 이름(인덱스로 찾는다)", () => {
    expect(fitOf(pa(0, 1, 0.01, false), ANCHORS)).toEqual({ kind: "between", other: "Agent Memory" });
    expect(fitOf(pa(1, 2, 0.049, false), ANCHORS)).toEqual({ kind: "between", other: "Reasoning" });
  });
  it("분명히 한 앵커에 든 별(margin ≥ 여유 · 2순위 없음)은 null", () => {
    expect(fitOf(pa(0, 1, AMBIGUOUS_MARGIN, false), ANCHORS)).toBeNull();
    expect(fitOf(pa(0, null, 0.3, false), ANCHORS)).toBeNull();
  });
  it("잔여 = 가장 가까운 앵커(top) · 재료 있는 앵커가 없으면(top null) null", () => {
    expect(fitOf(pa(2, 0, 0.01, true), ANCHORS)).toEqual({ kind: "far", nearest: "Reasoning" });
    expect(fitOf(pa(null, null, 0, true), ANCHORS)).toBeNull();
  });
});
