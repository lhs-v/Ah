import { describe, it, expect } from "vitest";
import { citationJumpOf, citationVelocityOf, newlyRisingOf, starVelocityOf, VELOCITY_WINDOW_DAYS } from "@/graph/citation-velocity";
import { GROWTH_SIZE_PRIOR, isRising, pickComets } from "@/graph/comet-rise";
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

// 혜성 기준(지도 UX 스펙 §11) — 보정 점프: 속도와 같은 창(28일) 안에서 이웃한 두 관측 사이에 앞 값 + 50을 넘게 뛰었나.
describe("citationJumpOf — 창 안 보정 점프(속도와 같은 창)", () => {
  const nerf = [c(26, 0), c(22, 0), c(19, 0), c(15, 0), c(12, 928), c(9, 993), c(6, 1155), c(3, 1257), c(0, 1490)];

  it("NeRF 0 → 928이 창 안이면 true — 뒤로 계속 늘어도 · 순서와 무관", () => {
    expect(citationJumpOf(nerf)).toBe(true);
    expect(citationJumpOf([...nerf].reverse())).toBe(true);
    expect(citationJumpOf(nerf.slice(4))).toBe(false); // 점프 뒤 걸음들(+65·+162·+102·+233)은 점프가 아니다
  });

  it("문턱 = 앞 값 + GROWTH_SIZE_PRIOR — 그만큼까지는 점프가 아니다 · 0에서는 50까지", () => {
    expect(GROWTH_SIZE_PRIOR).toBe(50);
    expect(citationJumpOf([c(6, 10), c(0, 10 + 10 + 50)])).toBe(false);
    expect(citationJumpOf([c(6, 10), c(0, 10 + 10 + 51)])).toBe(true);
    expect(citationJumpOf([c(6, 0), c(3, 50)])).toBe(false);
    expect(citationJumpOf([c(6, 0), c(3, 51)])).toBe(true);
  });

  it("창(28일) 밖의 점프는 보지 않는다 — 경계(28일)는 창 안", () => {
    expect(citationJumpOf([c(40, 0), c(35, 900), c(12, 950), c(6, 960), c(0, 970)])).toBe(false);
    expect(citationJumpOf([c(29, 0), c(28, 900), c(0, 970)])).toBe(false); // 29일 전 점은 창 밖 — 속도도 28일 전 900부터 잰다
    expect(citationJumpOf([c(28, 0), c(27, 900), c(0, 970)])).toBe(true);
  });

  it("한 번만 늘었거나 줄었거나 그대로면 false — 꾸준함은 보지 않는다 · 관측 둘 미만 false", () => {
    expect(citationJumpOf([c(12, 3), c(9, 3), c(6, 3), c(3, 3), c(0, 8)])).toBe(false); // 한 걸음 +5
    expect(citationJumpOf([c(12, 860), c(9, 874), c(6, 886), c(5, 890), c(3, 890), c(0, 893)])).toBe(false); // 사이 걸음 +0
    expect(citationJumpOf([c(6, 1000), c(0, 10)])).toBe(false); // 줄어든 걸음
    expect(citationJumpOf([])).toBe(false);
    expect(citationJumpOf([c(0, 520)])).toBe(false);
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

describe("newlyRisingOf — 방금 혜성이 되었나(서재 소식 '인용 급증' = 지도 혜성과 한 규칙)", () => {
  it("지금은 혜성 기준을 넘고 마지막 관측 날을 빼면 넘지 않을 때만 — 창의 양 끝 · 주당 인용 · 성장률", () => {
    const hit = newlyRisingOf([c(20, 100), c(10, 101), c(0, 112)], 100);
    expect(hit).toEqual({ from: c(20, 100), to: c(0, 112), perWeek: expect.closeTo(4.2, 6), growth: expect.closeTo(0.028, 6) });
    expect(newlyRisingOf([c(20, 100), c(10, 110), c(0, 120)], 100)).toBeNull(); // 이미 혜성
    expect(newlyRisingOf([c(20, 100), c(10, 101), c(0, 104)], 100)).toBeNull(); // 주 1.4편 — 문턱(주 3편) 아래
    expect(newlyRisingOf([c(20, 10), c(10, 11), c(0, 200)], 100)).toBeNull();   // 창 안 보정 점프
    expect(newlyRisingOf([c(0, 112)], 100)).toBeNull();                          // 점 하나 — 속도 없음
  });

  it("지도 혜성 고르기와 같은 술어(isRising) — 같은 노드면 둘의 판정이 같다", () => {
    const nodes = [
      { id: "a", kind: "paper", citationVelocity: 4.2, citationCount: 100, citationJump: false },
      { id: "b", kind: "paper", citationVelocity: 1.4, citationCount: 100, citationJump: false },
      { id: "c", kind: "paper", citationVelocity: 9, citationCount: 100, citationJump: true },
    ];
    const picked = pickComets(nodes, "rise").scoreById;
    for (const n of nodes) expect(picked.has(n.id)).toBe(isRising(n));
  });
});
