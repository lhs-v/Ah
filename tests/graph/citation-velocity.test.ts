import { describe, it, expect } from "vitest";
import { citationVelocityOf } from "@/graph/citation-velocity";
import { MIN_VELOCITY_INTERVAL_DAYS, velocityOf } from "@/recommend/rank";
import { citationHistoryDay } from "@/ingest/citation-history";

const DAY = 86_400_000;
const NOW = new Date("2026-10-23T00:00:00Z");
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

describe("citationVelocityOf — 인용 속도(혜성 2묶음 A)", () => {
  it("관측이 없으면 null", () => {
    expect(citationVelocityOf([], 2020, NOW)).toBeNull();
  });

  it("가장 이른·가장 늦은 관측이 6일 이상 떨어지면 (차 / 주) — 순서와 무관", () => {
    const rows = [
      { observedAt: at(0), citationCount: 140 },
      { observedAt: at(14), citationCount: 100 },
      { observedAt: at(7), citationCount: 130 }, // 가운데 점은 쓰지 않는다
    ];
    expect(citationVelocityOf(rows, 2020, NOW)).toBeCloseTo(20, 6); // 40 / 2주
  });

  it("간격이 문턱 미만이면 연평균 폴백 — velocityOf의 폴백과 같은 값(수식 한 벌)", () => {
    const rows = [
      { observedAt: at(0), citationCount: 1000 },
      { observedAt: at(MIN_VELOCITY_INTERVAL_DAYS - 1), citationCount: 900 },
    ];
    const fallback = velocityOf({ citationCount: 1000, prevCitationCount: null, countedAt: null, prevCountedAt: null, year: 2021 }, NOW);
    expect(citationVelocityOf(rows, 2021, NOW)).toBeCloseTo(fallback!, 9);
    expect(fallback!).toBeCloseTo(1000 / 5 / (365.25 / 7), 9); // 2026 − 2021 = 5년
  });

  it("관측 하나면 연평균 폴백 · 연도도 없으면 null", () => {
    const one = [{ observedAt: at(0), citationCount: 520 }];
    expect(citationVelocityOf(one, 2025, NOW)).toBeCloseTo(520 / 1 / (365.25 / 7), 9);
    expect(citationVelocityOf(one, null, NOW)).toBeNull();
  });

  it("정확히 문턱(6일)이면 두 점의 차를 쓴다 · 줄면 음수 그대로", () => {
    const rows = [
      { observedAt: at(MIN_VELOCITY_INTERVAL_DAYS), citationCount: 60 },
      { observedAt: at(0), citationCount: 54 },
    ];
    expect(citationVelocityOf(rows, 2020, NOW)).toBeCloseTo(-6 / (MIN_VELOCITY_INTERVAL_DAYS / 7), 9);
  });

  it("이력 점의 키는 관측 날의 UTC 자정(같은 날 두 번이면 덮어쓰는 단위)", () => {
    expect(citationHistoryDay(new Date("2026-10-23T23:59:59Z")).toISOString()).toBe("2026-10-23T00:00:00.000Z");
    expect(citationHistoryDay(new Date("2026-10-23T00:00:00Z")).toISOString()).toBe("2026-10-23T00:00:00.000Z");
  });
});
