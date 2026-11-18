import { describe, it, expect } from "vitest";
import { citationSteadyOf, citationVelocityOf, starVelocityOf, VELOCITY_WINDOW_DAYS } from "@/graph/citation-velocity";
import { GROWTH_SIZE_PRIOR } from "@/graph/comet-rise";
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

// 혜성 기준 시안(지도 UX 스펙 §11) — 꾸준한 증가: 최근 측정 간격(6일 이상) 둘 모두 증가 ∧ 창 안 보정 점프 없음.
describe("citationSteadyOf — 인용이 꾸준히 늘었나(같은 창·같은 6일 문턱)", () => {
  // 3일마다 찍는 스냅숏 모양: 18·15·12·9·6·3·0일 전.
  const series = (vals: number[]) => vals.map((v, i) => c(3 * (vals.length - 1 - i), v));

  it("측정 간격 둘(F=12일 전 → M=6일 전 → L=오늘)이 모두 늘면 true · 순서와 무관", () => {
    expect(citationSteadyOf(series([100, 102, 104, 106, 108]))).toBe(true);
    expect(citationSteadyOf([c(0, 110), c(12, 100), c(6, 105)])).toBe(true);
  });

  it("한 번 뛴 수는 떨어진다 — 한 간격만 늘고 다른 간격은 그대로", () => {
    expect(citationSteadyOf(series([100, 100, 100, 100, 140]))).toBe(false); // 마지막 간격만(M → L)
    expect(citationSteadyOf(series([100, 140, 140, 140, 140]))).toBe(false); // 앞 간격만(F → M)
    expect(citationSteadyOf(series([100, 101, 103, 102, 102]))).toBe(false); // 마지막 간격이 줄었다
  });

  it("사이 걸음의 0은 상관없다 — 6일 간격으로만 본다(스냅숏·재수확이 섞여 1~3일 걸음은 흔히 0)", () => {
    // MemoryBank 모양(11-05 → 11-17): …+14, +12, +4, +0, +3 — 연속 걸음 마지막 둘은 +0·+3이지만 6일 간격 둘(+26 · +7)은 모두 늘었다.
    const rows = [c(12, 860), c(9, 874), c(6, 886), c(5, 890), c(3, 890), c(0, 893)];
    expect(citationSteadyOf(rows)).toBe(true);
  });

  it("창 안 보정 점프(이웃 걸음이 앞 값 + 50 초과)면 false — NeRF 0 → 928 뒤로 계속 늘어도", () => {
    const nerf = [c(26, 0), c(22, 0), c(19, 0), c(15, 0), c(12, 928), c(9, 993), c(6, 1155), c(3, 1257), c(0, 1490)];
    expect(citationSteadyOf(nerf)).toBe(false);
    expect(citationSteadyOf(nerf.slice(4))).toBe(true); // 점프가 창 밖이면 ①만 본다(같은 걸음들)
    // 문턱: 앞 값 + GROWTH_SIZE_PRIOR까지는 점프가 아니다.
    expect(GROWTH_SIZE_PRIOR).toBe(50);
    expect(citationSteadyOf([c(12, 10), c(6, 10 + 10 + 50), c(0, 71)])).toBe(true);
    expect(citationSteadyOf([c(12, 10), c(6, 10 + 10 + 51), c(0, 72)])).toBe(false);
  });

  it("창(28일) 밖의 점프는 보지 않는다", () => {
    expect(citationSteadyOf([c(40, 0), c(35, 900), c(12, 950), c(6, 960), c(0, 970)])).toBe(true);
  });

  it("이력이 모자라면 false — 점 둘 · 측정 간격 하나(12일 미만)", () => {
    expect(citationSteadyOf([])).toBe(false);
    expect(citationSteadyOf([c(7, 100), c(0, 120)])).toBe(false);
    expect(citationSteadyOf(series([21, 24, 29]))).toBe(false); // 6일 이력 — 새로 들어온 논문(Sycophantic AI 모양)
    expect(citationSteadyOf([c(11, 100), c(6, 105), c(0, 110)])).toBe(false); // F가 M보다 5일 앞뿐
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
