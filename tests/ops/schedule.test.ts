/** 운영 스케줄 신선도(§10) — 순수 로직: 잡별 간격·3색 판정·다음 예정·러너 skip 가드. */
import { describe, it, expect } from "vitest";
import {
  JOB_INTERVAL_DAYS,
  RUNNER_GUARD_DAYS,
  freshnessOf,
  buildFreshnessCards,
  runnerShouldSkip,
  curateDue,
  type FreshnessSource,
} from "@/ops/schedule";

const DAY = 86_400_000;
const NOW = new Date("2026-07-19T00:00:00Z").getTime();
const ago = (days: number) => new Date(NOW - days * DAY);

describe("JOB_INTERVAL_DAYS", () => {
  it("conferences는 14일·나머지 주요 소스는 7일(§10 사용자 확정)", () => {
    expect(JOB_INTERVAL_DAYS.conferences).toBe(14);
    expect(JOB_INTERVAL_DAYS.cwc).toBe(7);
    expect(JOB_INTERVAL_DAYS.s2).toBe(7);
    expect(JOB_INTERVAL_DAYS.github).toBe(7);
    expect(JOB_INTERVAL_DAYS.curate).toBe(7); // 개념 큐레이션(개념 층 §3.1) — 데몬이 이 간격으로 스스로 연다
  });
});

describe("freshnessOf", () => {
  it("한 번도 안 돈 잡(마지막 성공 없음)은 지연", () => {
    expect(freshnessOf(null, 7, NOW)).toBe("stale");
  });
  it("주기 이내면 신선", () => {
    expect(freshnessOf(ago(3), 7, NOW)).toBe("fresh");
    expect(freshnessOf(ago(6.9), 7, NOW)).toBe("fresh");
  });
  it("1주기 초과 2주기 이내면 주의", () => {
    expect(freshnessOf(ago(9), 7, NOW)).toBe("warn");
    expect(freshnessOf(ago(13), 7, NOW)).toBe("warn");
  });
  it("2주기 이상 지나면 지연", () => {
    expect(freshnessOf(ago(15), 7, NOW)).toBe("stale");
  });
  it("conferences는 14일 기준 — 10일 전은 여전히 신선", () => {
    expect(freshnessOf(ago(10), 14, NOW)).toBe("fresh");
    expect(freshnessOf(ago(20), 14, NOW)).toBe("warn");
    expect(freshnessOf(ago(30), 14, NOW)).toBe("stale");
  });
});

describe("buildFreshnessCards", () => {
  const lastOk: Partial<Record<FreshnessSource, Date>> = {
    s2: ago(2),
    cwc: ago(9),
    github: ago(20),
    conferences: ago(3),
  };
  it("§10 ①의 4개 소스 카드를 순서대로 만든다", () => {
    const cards = buildFreshnessCards(lastOk, NOW);
    expect(cards.map((c) => c.source)).toEqual(["s2", "cwc", "github", "conferences"]);
  });
  it("각 카드에 3색·경과일·다음 예정(마지막+간격)을 계산", () => {
    const cards = buildFreshnessCards(lastOk, NOW);
    const s2 = cards.find((c) => c.source === "s2")!;
    expect(s2.status).toBe("fresh");
    expect(s2.daysAgo).toBe(2);
    // 다음 예정 = 마지막 성공 + 간격(7일) = 5일 남음.
    expect(s2.dueInDays).toBe(5);

    const gh = cards.find((c) => c.source === "github")!;
    expect(gh.status).toBe("stale"); // 20일 > 14일(2주기)
    expect(gh.dueInDays).toBe(-13); // 7 - 20 = 이미 13일 지남
  });
  it("마지막 성공 없는 소스는 daysAgo null·지연·dueInDays null", () => {
    const cards = buildFreshnessCards({ s2: ago(1) }, NOW);
    const cwc = cards.find((c) => c.source === "cwc")!;
    expect(cwc.lastOk).toBeNull();
    expect(cwc.daysAgo).toBeNull();
    expect(cwc.status).toBe("stale");
    expect(cwc.dueInDays).toBeNull();
  });
});

describe("curateDue — 데몬이 스스로 재는 큐레이션 주기(개념 층 §3.1 · R5)", () => {
  const HOUR = 3_600_000;
  /** n번째 연속 실패가 h시간 전에 있었다. */
  const fail = (n: number, hoursAgo: number) => ({ at: new Date(NOW - hoursAgo * HOUR), n });

  it("한 번도 안 돌았으면 도래(첫 회차는 기동 직후 배치 틱이 연다)", () => {
    expect(curateDue(null, null, NOW)).toBe(true);
  });
  it("간격(7일) 안이면 아직 — 배치 틱은 enrich·verify가 가져간다", () => {
    expect(curateDue(ago(1), null, NOW)).toBe(false);
    expect(curateDue(ago(6.9), null, NOW)).toBe(false);
  });
  it("간격이 지나면 도래 — 경계(정확히 7일)도 포함한다", () => {
    expect(curateDue(ago(7), null, NOW)).toBe(true);
    expect(curateDue(ago(30), null, NOW)).toBe(true);
  });

  // 실패 백오프(수정 라운드 1 M1). 주기가 도래한 뒤로는 ok 행이 생길 때까지 판정이 계속 참이라,
  // 결정적으로 실패하는 회차가 배치 틱마다(1시간) LLM 호출을 태운다 — 그 증폭을 막는 표다.
  it("ok가 신선하면 실패가 있어도 아직(주기가 먼저다 — 실패 쿨다운은 주기가 된 뒤의 문제)", () => {
    expect(curateDue(ago(1), fail(3, 0.1), NOW)).toBe(false);
  });
  it("주기는 됐는데 마지막 시도가 실패 — 쿨다운 안이면 아직(1회 실패 = 1시간)", () => {
    expect(curateDue(ago(9), fail(1, 0.5), NOW)).toBe(false);
    expect(curateDue(null, fail(1, 0.5), NOW)).toBe(false); // ok가 아예 없어도 백오프는 선다
  });
  it("쿨다운이 지나면 다시 연다(경계는 열려 있다 — failureWaitMs와 같은 잣대)", () => {
    expect(curateDue(ago(9), fail(1, 1), NOW)).toBe(true);
    expect(curateDue(ago(9), fail(1, 3), NOW)).toBe(true);
  });
  it("연속 실패마다 대기가 두 배 — 3회째 실패면 4시간", () => {
    expect(curateDue(ago(9), fail(3, 3.9), NOW)).toBe(false);
    expect(curateDue(ago(9), fail(3, 4), NOW)).toBe(true);
  });
  it("상한은 24시간 — 실패가 아무리 쌓여도 하루 뒤에는 다시 해 본다", () => {
    expect(curateDue(ago(30), fail(20, 23.9), NOW)).toBe(false);
    expect(curateDue(ago(30), fail(20, 24), NOW)).toBe(true);
  });
});

describe("runnerShouldSkip (러너 신선도 가드 — 6일)", () => {
  it("weekly 마지막 성공이 6일 이내면 skip(중복 방지)", () => {
    expect(RUNNER_GUARD_DAYS).toBe(6);
    expect(runnerShouldSkip(ago(3), NOW)).toBe(true);
    expect(runnerShouldSkip(ago(5.9), NOW)).toBe(true);
  });
  it("6일 넘게 지났으면 실행(만회)", () => {
    expect(runnerShouldSkip(ago(6.1), NOW)).toBe(false);
    expect(runnerShouldSkip(ago(30), NOW)).toBe(false);
  });
  it("한 번도 안 돌았으면 실행", () => {
    expect(runnerShouldSkip(null, NOW)).toBe(false);
  });
});
