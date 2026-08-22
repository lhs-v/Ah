/**
 * I2: weekly 동시성 가드 테스트.
 * S-Task C3: weeklyHandler가 app/api/cron/weekly/logic → src/ops/weekly-handler로 이사
 * (계층 위반 수리)하며 이 테스트도 tests/api/weekly-route.test.ts에서 따라왔다 — 가드 동작 불변.
 */
import { describe, it, expect, afterEach } from "vitest";
import { weeklyRunning, weeklyHandler } from "@/ops/weekly-handler";

// 각 테스트 후 가드 리셋(모듈 상태 오염 방지)
afterEach(() => {
  weeklyRunning.reset();
});

// 빠른 목 단계 실행(실제 DB·S2 호출 없음)
function makeFastSteps() {
  return {
    cwc: async () => ({ updated: 0 }),
    github: async () => ({ done: 0 }),
    conferences: async () => ({ scanned: [] }),
    s2: async () => ({ updated: 0 }),
    authors: async () => 0,
    rebuild: async () => ({ auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0 }),
    judge: async () => ({ candidates: 0, judged: 0, applied: 0, promoted: 0, parseFailed: 0 }),
    evolution: async () => {},
  };
}

describe("I2 — weekly 동시성 in-flight 가드", () => {
  it("첫 번째 호출은 200 ok를 반환한다", async () => {
    const steps = makeFastSteps();
    const res = await weeklyHandler(steps);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it("실행 중 두 번째 호출은 409 {error:'이미 실행 중'}을 반환한다", async () => {
    // 첫 번째 호출이 끝나기 전에 두 번째 호출 — delay로 재현
    let resolveFirst!: () => void;
    const slowSteps = {
      cwc: () => new Promise<{ updated: number }>((res) => { resolveFirst = () => res({ updated: 0 }); }),
      github: async () => ({ done: 0 }),
      conferences: async () => ({ scanned: [] }),
      s2: async () => ({ updated: 0 }),
      authors: async () => 0,
      rebuild: async () => ({ auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0 }),
      judge: async () => ({ candidates: 0, judged: 0, applied: 0, promoted: 0, parseFailed: 0 }),
      evolution: async () => {},
    };

    const firstPromise = weeklyHandler(slowSteps);
    // 첫 번째가 cwc 대기 중에 두 번째 호출
    const second = await weeklyHandler(makeFastSteps());
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("이미 실행 중");

    // 첫 번째 완료
    resolveFirst();
    const first = await firstPromise;
    expect(first.status).toBe(200);
  });

  it("첫 번째 완료 후 두 번째 호출은 정상 실행된다", async () => {
    const steps = makeFastSteps();
    const first = await weeklyHandler(steps);
    expect(first.status).toBe(200);

    // 첫 번째 완료 → 가드 해제됨
    const second = await weeklyHandler(steps);
    expect(second.status).toBe(200);
    expect(second.body.ok).toBe(true);
  });
});
