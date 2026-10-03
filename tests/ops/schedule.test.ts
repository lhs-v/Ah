/** 운영 스케줄 신선도(§10) — 순수 로직: 3색 판정·다음 예정·간격 원천(잡 메타 기본값 — 실행 구조 리뉴얼 Task 10).
 *  은퇴: JOB_INTERVAL_DAYS 표·주간 러너 6일 가드(runnerShouldSkip)·curateDue — 주기·실패 백오프 판정은
 *  Task 3 스케줄러 테스트(tests/jobs/*)가 지킨다(표가 두 벌이면 한쪽만 고쳐지는 날이 온다). */
import { describe, it, expect } from "vitest";
import {
  freshnessOf, buildFreshnessCards, freshnessIntervalDays, FRESHNESS_SOURCES, type FreshnessSource,
} from "@/ops/schedule";
import { JOB_META } from "@/jobs/registry-meta";

const DAY = 86_400_000;
const NOW = new Date("2026-07-19T00:00:00Z").getTime();
const ago = (days: number) => new Date(NOW - days * DAY);

describe("신선도 간격 — 잡 메타 기본값에서 파생", () => {
  it("conferences 14일·s2·cwc·github 1일(10-03 — 회차 크기를 목표 최대 나이로 계산하고 매일 한 회차, JOB_META가 정본)", () => {
    expect(freshnessIntervalDays("conferences")).toBe(14);
    expect(freshnessIntervalDays("cwc")).toBe(1);
    expect(freshnessIntervalDays("s2")).toBe(1);
    expect(freshnessIntervalDays("github")).toBe(1);
  });
  it("표가 두 벌이 아니다 — 카드의 intervalDays는 JOB_META 값 그 자체", () => {
    const cards = buildFreshnessCards({}, NOW);
    expect(cards.map((c) => c.source)).toEqual([...FRESHNESS_SOURCES]);
    for (const c of cards) expect(c.intervalDays).toBe(JOB_META[c.source].defaults.intervalDays);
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
    // 계산만 보는 테스트라 간격을 7일로 고정한다(기본값은 위 "신선도 간격"이 핀한다 — 10-03부터 수확 셋은 1일).
    const cards = buildFreshnessCards(lastOk, NOW, () => 7);
    const s2 = cards.find((c) => c.source === "s2")!;
    expect(s2.status).toBe("fresh");
    expect(s2.daysAgo).toBe(2);
    expect(s2.dueInDays).toBe(5); // 마지막 성공 + 간격(7일) = 5일 남음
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
