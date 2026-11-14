import { describe, it, expect } from "vitest";
import {
  stripTier, fullWindow, yearWindow, lerpWindow, stripTimeScale, logFrac, lineXs, groupLines, nearestGroup, emphasisOrder,
  labelCandidates, emphasizedIds, placeStripLabels, approxTextW, yearCounts, stripSummary, monthLabel, nowT,
  type StripLine,
} from "@/graph/starlight-strip";
import { makeRadialScale } from "@/graph/singularity";
import * as fx from "@/graph/fx-scale";
import {
  STRIP_SPARSE_MAX, STRIP_DENSE_MIN, STRIP_DENSE_TOP_K, STRIP_DENSITY_GAIN, STRIP_BLEND_DX, STRIP_LOG_TOP, STRIP_ALIGN_TOL,
  STRIP_THREAD_ALPHA, STRIP_FAINT_ALPHA, STRIP_GLINT_R,
  STRIP_STAR_CORE_R, STRIP_STAR_MID_R, STRIP_STAR_GLOW_R, STRIP_STAR_GLOW_ALPHA, STRIP_STAR_SELF_MUL,
} from "@/graph/fx-scale";
import { STRIP_BEAM_DELAY_MS, STRIP_BEAM_MS, STRIP_ZOOM_MS, MOTION } from "@/graph/motion";

describe("별빛 띠 — 정본 값(스펙 §10과 함께 바꾼다)", () => {
  it("단계 경계 3·21 · 대표 8 · 묶기 4px · 밀도 이득 2 · 세로 꼭대기 5.5", () => {
    expect([STRIP_SPARSE_MAX, STRIP_DENSE_MIN, STRIP_DENSE_TOP_K, STRIP_BLEND_DX, STRIP_DENSITY_GAIN, STRIP_LOG_TOP]).toEqual([3, 21, 8, 4, 2, 5.5]);
  });
  it("회전 허용 ±60° · 빛실 0.85 · 흐린 선 0.45 · 반짝 고리 12px", () => {
    expect(Math.round((STRIP_ALIGN_TOL * 180) / Math.PI)).toBe(60);
    expect([STRIP_THREAD_ALPHA, STRIP_FAINT_ALPHA, STRIP_GLINT_R]).toEqual([0.85, 0.45, 12]);
  });
  it("꼭지 = 작은 별 — 코어 1.0(옅은 가운데는 작게) · 중간 3.4 · 바깥 번짐 8px(알파 0.5) · 이 논문 ×1.4", () => {
    expect([STRIP_STAR_CORE_R, STRIP_STAR_MID_R, STRIP_STAR_GLOW_R, STRIP_STAR_GLOW_ALPHA, STRIP_STAR_SELF_MUL]).toEqual([1, 3.4, 8, 0.5, 1.4]);
  });
  it("은퇴 — 읽는 별을 지나는 시간 고리(11-14, 얻을 정보가 없었다)", () => {
    expect((fx as Record<string, unknown>).STRIP_ARC_SPAN).toBeUndefined();
  });
  it("시간은 표의 이름 — 빛줄기 지연 MEDIUM · 머묾 LONG · 연도 펼치기 MEDIUM", () => {
    expect([STRIP_BEAM_DELAY_MS, STRIP_BEAM_MS, STRIP_ZOOM_MS]).toEqual([MOTION.MEDIUM, MOTION.LONG, MOTION.MEDIUM]);
  });
});

const line = (id: string, t: number, c: number | null, kind: "anc" | "desc" = "anc", grade = 1): StripLine =>
  ({ id, t, c, kind, grade, label: id, hue: "#888888" });
const sky = makeRadialScale({ minYear: 2013, maxYear: 2027, horizon: 2013 });

describe("띠 단계 — 관계 수", () => {
  it("0 없음 · 1~3 드묾 · 4~20 보통 · 21 이상 빽빽", () => {
    expect([0, 1, 3, 4, 20, 21, 72].map((n) => stripTier(n, STRIP_SPARSE_MAX, STRIP_DENSE_MIN)))
      .toEqual(["none", "sparse", "sparse", "normal", "normal", "dense", "dense"]);
  });
});

describe("기간", () => {
  it("전체 = 가장 이른 해 첫날 ~ 지금", () => {
    expect(fullWindow([line("a", 2020.38, 1), line("b", 2023.7, 1)], 2025.13, 2026.87)).toEqual({ from: 2020, to: 2026.87 });
  });
  it("관계가 없어도 이 논문의 해에서 시작한다", () => {
    expect(fullWindow([], 2026.17, 2026.87)).toEqual({ from: 2026, to: 2026.87 });
  });
  it("펼친 해 = 그 해 첫날 ~ 이듬해 첫날, 올해면 지금까지", () => {
    expect(yearWindow(2024, 2026.87)).toEqual({ from: 2024, to: 2025 });
    expect(yearWindow(2026, 2026.87)).toEqual({ from: 2026, to: 2026.87 });
  });
  it("전이 보간", () => {
    expect(lerpWindow({ from: 2020, to: 2026 }, { from: 2024, to: 2025 }, 0.5)).toEqual({ from: 2022, to: 2025.5 });
  });
});

describe("가로 자 — 하늘 시간 자 + 밀도 이득", () => {
  const lines = [line("a", 2020.4, 1), line("b", 2026.1, 1), line("c", 2026.15, 1), line("d", 2026.4, 1)];
  const win = { from: 2020, to: 2026.87 };
  it("양 끝은 x0·x1, 순서를 지킨다(단조)", () => {
    const x = stripTimeScale(lines, win, 50, 790, sky.radius, STRIP_DENSITY_GAIN);
    expect(x(2020)).toBeCloseTo(50, 6);
    expect(x(2026.87)).toBeCloseTo(790, 6);
    let prev = -Infinity;
    for (let t = 2020; t <= 2026.87; t += 0.05) { const v = x(t); expect(v).toBeGreaterThanOrEqual(prev - 1e-9); prev = v; }
  });
  it("이득 0이면 하늘 자 비례(최근일수록 넓다 — 감마 압축)", () => {
    const x = stripTimeScale(lines, win, 0, 1000, sky.radius, 0);
    expect(x(2021) - x(2020)).toBeLessThan(x(2026) - x(2025));
  });
  it("선이 몰린 달은 이득만큼 넓어진다", () => {
    const flat = stripTimeScale(lines, win, 0, 1000, sky.radius, 0);
    const gained = stripTimeScale(lines, win, 0, 1000, sky.radius, STRIP_DENSITY_GAIN);
    const w = (f: (t: number) => number) => f(2026 + 2 / 12) - f(2026 + 1 / 12); // 선 둘이 든 달(2026-02)
    expect(w(gained) / w(flat)).toBeGreaterThan(1.5);
  });
  it("기간 밖 t는 가장자리에 붙는다", () => {
    const x = stripTimeScale(lines, win, 10, 20, sky.radius, 0);
    expect([x(2010), x(2030)]).toEqual([10, 20]);
  });
});

describe("세로 몫 — log10(1 + 인용) / 꼭대기", () => {
  it("0 → 0, 10만 근처 → 5/5.5, 넘치면 1, 미수확은 null(값을 지어내지 않는다)", () => {
    expect(logFrac(0, 5.5)).toBe(0);
    expect(logFrac(99999, 5.5)).toBeCloseTo(5 / 5.5, 6);
    expect(logFrac(10 ** 7, 5.5)).toBe(1);
    expect(logFrac(null, 5.5)).toBeNull();
  });
});

describe("겹친 선 묶기·가장 가까운 묶음", () => {
  const xOf = (t: number) => (t - 2020) * 100;
  const xl = (l: StripLine) => xOf(l.t);
  it("같은 쪽 선이 dx보다 가까우면 묶고, 대표는 가장 많이 인용된 선", () => {
    const g = groupLines([line("a", 2021, 10), line("b", 2021.02, 500), line("c", 2023, 1)], xl, 4);
    expect(g.map((x) => x.lines.map((l) => l.id))).toEqual([["a", "b"], ["c"]]);
    expect(g[0].top.id).toBe("b");
    expect(g[0].x).toBeCloseTo(102, 6);
  });
  it("쪽이 다르면 가까워도 묶지 않는다", () => {
    const g = groupLines([line("a", 2021, 10, "anc"), line("b", 2021.01, 5, "desc")], xl, 4);
    expect(g).toHaveLength(2);
  });
  it("포인터 x에 가장 가까운 묶음", () => {
    const g = groupLines([line("a", 2021, 1), line("c", 2023, 1)], xl, 4);
    expect(nearestGroup(g, 260)?.top.id).toBe("c");
    expect(nearestGroup([], 10)).toBeNull();
  });
  it("같은 달 선은 그 달 칸 안에 고르게 벌린다 — 받은 빛 먼저, 칸 밖으로 나가지 않는다", () => {
    const t = 2026 + 0.5 / 12;
    const xs = lineXs([line("a", t, 5, "desc"), line("b", t, 9, "anc"), line("c", t, 1, "desc"), line("d", 2024.3, 1)], (u) => (u - 2020) * 1200);
    const a = (t - 1 / 24 - 2020) * 1200, b = (t + 1 / 24 - 2020) * 1200;
    expect(xs.get("b")!).toBeLessThan(xs.get("a")!);
    expect(xs.get("a")!).toBeLessThan(xs.get("c")!);
    for (const id of ["a", "b", "c"]) { expect(xs.get(id)!).toBeGreaterThan(a); expect(xs.get(id)!).toBeLessThan(b); }
    expect(xs.get("d")).toBeCloseTo((2024.3 - 2020) * 1200, 6);
  });
});

describe("이름 붙일 순서·대표 선", () => {
  const ls = [line("a", 2021, 100, "anc", 1), line("b", 2022, 5, "anc", 3), line("c", 2023, 900, "desc", 1), line("d", 2024, 50, "desc", 2)];
  it("단단한 순 = grade 큰 순, 같으면 인용 많은 순", () => {
    expect(emphasisOrder(ls).map((l) => l.id)).toEqual(["b", "d", "c", "a"]);
  });
  it("읽는 선과 방금 온 별이 먼저", () => {
    const g = groupLines(ls, (l) => (l.t - 2020) * 100, 4);
    expect(labelCandidates(g, "normal", STRIP_DENSE_TOP_K, "a", "c").map((x) => x.top.id).slice(0, 2)).toEqual(["a", "c"]);
  });
  it("빽빽하면 대표 topK(+ 읽는 선)만 후보, 굵은 선도 topK만", () => {
    const many = Array.from({ length: 30 }, (_, i) => line(`p${i}`, 2020 + i * 0.2, i, "desc", i < 3 ? 2 : 1));
    const g = groupLines(many, (l) => (l.t - 2020) * 100, 4);
    const cands = labelCandidates(g, "dense", 5, "p29", null);
    expect(cands.length).toBeLessThanOrEqual(6);
    expect(cands[0].top.id).toBe("p29");
    expect(emphasizedIds(many, "dense", 5).size).toBe(5);
    expect(emphasizedIds(many, "normal", 5).size).toBe(30);
  });
});

describe("글자 상자 배치", () => {
  it("오른쪽이 막히면 왼쪽, 둘 다 막히면 뺀다", () => {
    const bounds = { x0: 0, x1: 300, y0: 0, y1: 100 };
    const out = placeStripLabels(
      [{ key: "a", x: 100, y: 50, w: 60, h: 12 }, { key: "b", x: 104, y: 52, w: 60, h: 12 }, { key: "c", x: 102, y: 51, w: 60, h: 12 }],
      bounds,
    );
    expect(out.map((o) => [o.key, o.anchor])).toEqual([["a", "start"], ["b", "end"]]);
  });
  it("선 끝 자리가 막히면 같은 선 위로 한 줄씩 올린다(yMin까지) — 없으면 버린다", () => {
    const bounds = { x0: 0, x1: 300, y0: 0, y1: 100 };
    const a = { key: "a", x: 100, y: 80, w: 60, h: 10 };
    const b = { key: "b", x: 110, y: 80, w: 60, h: 10 };
    expect(placeStripLabels([a, b], bounds).map((o) => o.key)).toEqual(["a"]);
    const out = placeStripLabels([a, { ...b, yMin: 20 }], bounds);
    expect(out.map((o) => [o.key, o.anchor, o.y, o.raised])).toEqual([["a", "start", 80, false], ["b", "start", 69, true]]);
    // 올릴 자리가 yMin보다 위뿐이면 놓지 않는다.
    expect(placeStripLabels([a, { ...b, yMin: 75 }], bounds).map((o) => o.key)).toEqual(["a"]);
  });
  it("선 끝이 그림 맨 위에 닿으면 선 옆으로 내린다(yMax까지, 올린 것이 아니다)", () => {
    const bounds = { x0: 0, x1: 300, y0: 0, y1: 100 };
    const tall = { key: "t", x: 100, y: 5, w: 60, h: 10 };
    expect(placeStripLabels([tall], bounds)).toEqual([]);
    expect(placeStripLabels([{ ...tall, yMin: 0, yMax: 90 }], bounds).map((o) => [o.y, o.raised])).toEqual([[16, false]]);
  });
  it("경계를 넘는 자리는 쓰지 않는다", () => {
    expect(placeStripLabels([{ key: "a", x: 295, y: 50, w: 60, h: 12 }], { x0: 0, x1: 300, y0: 0, y1: 100 })[0].anchor).toBe("end");
  });
  it("한글은 넓게 어림한다", () => {
    expect(approxTextW("가나", 10)).toBeGreaterThan(approxTextW("ab", 10));
  });
});

describe("요약 수", () => {
  it("과거 쪽·미래 쪽·가장 몰린 해·발표 뒤 달 수", () => {
    const ls = [line("a", 2020.4, 1, "anc"), line("b", 2026.1, 1, "desc"), line("c", 2026.4, 1, "desc"), line("d", 2025.3, 1, "desc")];
    expect(stripSummary(ls, 2025.13, 2026.87)).toEqual({ past: 1, future: 3, peakYear: 2026, peakCount: 2, monthsSince: 21 });
  });
  it("해마다 수는 기간 안만", () => {
    expect([...yearCounts([line("a", 2019.5, 1), line("b", 2024.5, 1), line("c", 2024.9, 1)], { from: 2020, to: 2026 })]).toEqual([[2024, 2]]);
  });
});

describe("표기", () => {
  it("t → 연.월", () => {
    expect([monthLabel(2023 + 9.5 / 12), monthLabel(2020 + 0.5 / 12), monthLabel(2026 + 11.5 / 12)]).toEqual(["2023.10", "2020.01", "2026.12"]);
  });
  it("오늘 → t", () => {
    expect(nowT(new Date(Date.UTC(2026, 0, 1)))).toBe(2026);
    expect(nowT(new Date(Date.UTC(2026, 6, 2, 12)))).toBeCloseTo(2026.5, 2);
  });
});
