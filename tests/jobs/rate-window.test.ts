/**
 * 예산 두 가지(스펙 §3·J4) — 잡별 시간당 상한(60분 링)과 전역 일일 총량(로컬 자정 리셋).
 * 시각을 주입받는 순수 조각이라 진짜 한 시간을 기다리지 않는다. 링의 요점은 "가장 최근 N개만 들고 있어도
 * 창 안 건수의 답이 같다"이므로, 넘쳐 덮어쓴 뒤의 답을 따로 핀으로 박는다.
 */
import { describe, it, expect } from "vitest";
import { RateWindow, dailyCounter } from "@/jobs/rate-window";

const T0 = new Date("2026-09-23T03:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);

describe("RateWindow — 잡별 시간당 상한(60분 링)", () => {
  it("새 창은 상한 전부가 남아 있다", () => {
    const w = new RateWindow(3);
    expect(w.perHour).toBe(3);
    expect(w.remaining(T0)).toBe(3);
  });

  it("기록할 때마다 하나씩 줄고, 상한을 넘겨 기록해도(수동 실행) 0 아래로 내려가지 않는다", () => {
    const w = new RateWindow(3);
    w.record(at(0)); w.record(at(MIN)); w.record(at(2 * MIN));
    expect(w.remaining(at(3 * MIN))).toBe(0);
    w.record(at(4 * MIN)); // [지금 실행]은 상한을 무시하지만 기록은 한다
    expect(w.remaining(at(5 * MIN))).toBe(0);
  });

  it("경계: 정확히 60분 전 기록은 창 밖이다(60분-1ms까지는 창 안)", () => {
    const w = new RateWindow(3);
    w.record(at(0));
    expect(w.remaining(at(HOUR - 1))).toBe(2);
    expect(w.remaining(at(HOUR))).toBe(3);
  });

  it("링이 넘쳐 가장 오래된 기록을 덮어써도 창 안 건수가 정확하다", () => {
    const w = new RateWindow(2);
    w.record(at(0)); w.record(at(10 * MIN)); w.record(at(20 * MIN)); // 셋째가 0분 기록을 덮는다
    expect(w.remaining(at(HOUR + MIN))).toBe(0);      // 10분·20분 기록이 아직 창 안
    expect(w.remaining(at(HOUR + 10 * MIN))).toBe(1); // 10분 기록이 빠졌다
    expect(w.remaining(at(HOUR + 20 * MIN))).toBe(2);
  });

  it("여러 바퀴를 돌아도 최근 N개만 센다(며칠 사는 프로세스에서 배열이 자라지 않는다)", () => {
    const w = new RateWindow(3);
    for (let i = 0; i < 10; i++) w.record(at(i * MIN)); // 0..9분 — 링에는 7·8·9분만 남는다
    expect(w.remaining(at(9 * MIN))).toBe(0);
    expect(w.remaining(at(HOUR + 7 * MIN))).toBe(1); // 7분 만료 → 8·9분만 창 안
    expect(w.remaining(at(HOUR + 9 * MIN))).toBe(3);
  });

  it("상한 0은 끔 — 늘 0이고 기록해도 던지지 않는다", () => {
    const w = new RateWindow(0);
    expect(w.remaining(T0)).toBe(0);
    expect(() => w.record(T0)).not.toThrow();
    expect(w.remaining(at(2 * HOUR))).toBe(0);
  });

  it("상한 정규화 — 음수·NaN·Infinity는 0(끔), 소수는 내림", () => {
    expect(new RateWindow(-3).perHour).toBe(0);
    expect(new RateWindow(Number.NaN).perHour).toBe(0);
    expect(new RateWindow(Number.POSITIVE_INFINITY).perHour).toBe(0);
    expect(new RateWindow(2.7).perHour).toBe(2);
  });

  it("resize(줄임) — 가장 최근 기록을 새 길이만큼 보존한다", () => {
    const w = new RateWindow(3);
    w.record(at(0)); w.record(at(10 * MIN)); w.record(at(20 * MIN));
    w.resize(1);
    expect(w.perHour).toBe(1);
    expect(w.remaining(at(25 * MIN))).toBe(0);         // 20분 기록이 남았다
    expect(w.remaining(at(20 * MIN + HOUR))).toBe(1);
  });

  it("resize(늘림) — 기존 기록을 잃지 않는다(정책 저장 한 번으로 한 시간치 상한을 새로 얻지 않게)", () => {
    const w = new RateWindow(2);
    w.record(at(0)); w.record(at(10 * MIN));
    w.resize(5);
    expect(w.perHour).toBe(5);
    expect(w.remaining(at(15 * MIN))).toBe(3);
  });
});

describe("dailyCounter — 전역 일일 총량(로컬 자정 리셋)", () => {
  // 로컬 시각 생성자 — vitest는 TZ=UTC로 돌지만 이 생성자는 시간대와 무관하게 "그 날 그 시각"이다.
  const day = (d: number, h: number, m = 0, s = 0, ms = 0) => new Date(2026, 8, d, h, m, s, ms);

  it("처음엔 0 · 총량 null이면 남은 양도 null(상한 없음)", () => {
    const c = dailyCounter();
    expect(c.count(day(23, 9))).toBe(0);
    expect(c.remaining(day(23, 9), null)).toBeNull();
    expect(c.remaining(day(23, 9), 10)).toBe(10);
  });

  it("add는 1씩, n을 주면 n만큼(기동 시 오늘치 이력으로 시드하는 입구)", () => {
    const c = dailyCounter();
    c.add(day(23, 9));
    c.add(day(23, 9), 4);
    expect(c.count(day(23, 9))).toBe(5);
    expect(c.remaining(day(23, 9), 8)).toBe(3);
  });

  it("남은 양은 0 아래로 내려가지 않는다(수동 실행이 총량을 넘겨도)", () => {
    const c = dailyCounter();
    c.add(day(23, 9), 7);
    expect(c.remaining(day(23, 9), 5)).toBe(0);
  });

  it("로컬 자정에 0으로 돌아간다(23:59:59.999 → 00:00)", () => {
    const c = dailyCounter();
    c.add(day(23, 23, 59, 59, 999), 5);
    expect(c.count(day(23, 23, 59, 59, 999))).toBe(5);
    expect(c.count(day(24, 0))).toBe(0);
    expect(c.remaining(day(24, 0), 3)).toBe(3);
    c.add(day(24, 0));
    expect(c.count(day(24, 0))).toBe(1);
  });

  it("자정은 데몬 프로세스의 로컬 시간대 기준이다 — Asia/Seoul이면 15:00Z에 리셋된다", () => {
    const saved = process.env.TZ;
    process.env.TZ = "Asia/Seoul"; // UTC+9, 서머타임 없음
    try {
      const c = dailyCounter();
      c.add(new Date("2026-09-23T14:59:59.999Z"), 5); // 서울 23:59:59.999
      expect(c.count(new Date("2026-09-23T14:59:59.999Z"))).toBe(5);
      expect(c.count(new Date("2026-09-23T15:00:00.000Z"))).toBe(0); // 서울 24일 00:00
    } finally {
      if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
    }
  });

  it("같은 날 안에서는 시각이 바뀌어도 누적된다", () => {
    const c = dailyCounter();
    c.add(day(23, 0, 0, 0, 1));
    c.add(day(23, 12));
    c.add(day(23, 23, 59));
    expect(c.count(day(23, 23, 59, 59))).toBe(3);
  });
});
