import { describe, it, expect } from "vitest";
import { citationVelocityOf, starVelocityOf, VELOCITY_WINDOW_DAYS } from "@/graph/citation-velocity";
import { MIN_VELOCITY_INTERVAL_DAYS } from "@/recommend/rank";
import { citationHistoryDay } from "@/ingest/citation-history";

const DAY = 86_400_000;
const NOW = new Date("2026-10-23T00:00:00Z");
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);
const c = (daysAgo: number, citationCount: number) => ({ observedAt: at(daysAgo), citationCount });

// 혜성 2묶음 — 실측만(두 점·6일 이상, 폴백 없음) · 최근 창 28일(가장 늦은 관측에서).
describe("citationVelocityOf — 인용 속도(실측만 · 4주 창)", () => {
  it("상수 — 창 28일 · 문턱은 추천과 같은 6일", () => {
    expect(VELOCITY_WINDOW_DAYS).toBe(28);
    expect(MIN_VELOCITY_INTERVAL_DAYS).toBe(6);
  });

  it("관측 0·1점 → null(연평균 폴백 없음)", () => {
    expect(citationVelocityOf([])).toBeNull();
    expect(citationVelocityOf([c(0, 520)])).toBeNull();
  });

  it("두 점 5일 → null · 두 점 7일 → 차/주 · 정확히 6일이면 값", () => {
    expect(citationVelocityOf([c(5, 100), c(0, 150)])).toBeNull();
    expect(citationVelocityOf([c(7, 100), c(0, 150)])).toBeCloseTo(50, 9);
    expect(citationVelocityOf([c(6, 60), c(0, 54)])).toBeCloseTo(-6 / (6 / 7), 9); // 줄면 음수 그대로(혜성 판정은 > 0만)
  });

  it("창 밖(40일 전) 점은 보지 않는다 — 창 안에서 가장 이른 점과 비교 · 순서와 무관", () => {
    const rows = [c(0, 140), c(40, 0), c(14, 100), c(7, 130)];
    expect(citationVelocityOf(rows)).toBeCloseTo(20, 9); // (140 − 100) / 2주 — 40일 전 0은 무시
    expect(citationVelocityOf([c(40, 0), c(0, 100)])).toBeNull(); // 창 안에 짝이 없다
    expect(citationVelocityOf([c(28, 72), c(0, 100)])).toBeCloseTo(7, 9); // 경계(28일) 포함
  });

  it("이력 점의 키는 관측 날의 UTC 자정(같은 날 두 번이면 덮어쓰는 단위)", () => {
    expect(citationHistoryDay(new Date("2026-10-23T23:59:59Z")).toISOString()).toBe("2026-10-23T00:00:00.000Z");
    expect(citationHistoryDay(new Date("2026-10-23T00:00:00Z")).toISOString()).toBe("2026-10-23T00:00:00.000Z");
  });
});

describe("starVelocityOf — 스타 속도(같은 규칙)", () => {
  const s = (daysAgo: number, stars: number) => ({ observedAt: at(daysAgo), stars });
  it("한 점·5일 → null · 7일 → 스타/주 · 40일 전 점은 창 밖", () => {
    expect(starVelocityOf([s(0, 300)])).toBeNull();
    expect(starVelocityOf([s(5, 0), s(0, 300)])).toBeNull();
    expect(starVelocityOf([s(7, 1000), s(0, 1700)])).toBeCloseTo(700, 9);
    expect(starVelocityOf([s(40, 0), s(7, 1000), s(0, 1700)])).toBeCloseTo(700, 9);
  });
});
