/**
 * 데몬 기동 순서(스펙 §7.3 · 실행 구조 리뉴얼 Task 7): 잠금 → 좌초 회차 종결 → 공급자 정지 안내.
 * I/O를 전부 주입받는 조각이라 실제 연결·LISTEN 없이 순서와 분기를 못박을 수 있다
 * (실 LISTEN·advisory lock은 테스트하지 않는다 — 코디네이터 실측).
 */
import { describe, it, expect, vi } from "vitest";
import type { LlmProvider } from "@/db/schema";
import { runDaemonStartup, type DaemonStartupDeps } from "@/notes/daemon-startup";

const deps = (over: Partial<DaemonStartupDeps> = {}) => {
  const calls: string[] = [];
  const d: DaemonStartupDeps = {
    tryLock: vi.fn(async () => { calls.push("tryLock"); return true; }),
    wake: vi.fn(async () => { calls.push("wake"); }),
    abortUnfinishedRuns: vi.fn(async () => { calls.push("abort"); return 0; }),
    loadPaused: vi.fn(async (): Promise<LlmProvider[]> => { calls.push("loadPaused"); return []; }),
    log: vi.fn(),
    ...over,
  };
  return { d, calls };
};
const lines = (d: DaemonStartupDeps) =>
  (d.log as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]);

describe("runDaemonStartup", () => {
  it("잠금 성공 → 좌초 종결 → 정지 공급자 조회 순서로 진행한다", async () => {
    const { d, calls } = deps({ abortUnfinishedRuns: vi.fn(async () => 3) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: true, aborted: 3, paused: [] });
    expect(calls).toEqual(["tryLock", "loadPaused"]); // abort는 override라 calls에 안 실린다
    expect(d.abortUnfinishedRuns).toHaveBeenCalledOnce();
    expect(d.wake).not.toHaveBeenCalled();
  });

  it("잠금 실패 → 살아 있는 데몬을 깨우고 끝난다(§7.2 — 무엇을 보낼지는 호출부: tick 또는 run:<id>)", async () => {
    const { d } = deps({ tryLock: vi.fn(async () => false) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: false, reason: "locked" });
    expect(d.wake).toHaveBeenCalledOnce();
    // 잠금을 못 쥐었으면 남의 회차를 닫지 않는다 — 살아 있는 데몬의 진행 중 행을 aborted로 덮으면 거짓 이력.
    expect(d.abortUnfinishedRuns).not.toHaveBeenCalled();
    expect(d.loadPaused).not.toHaveBeenCalled();
    expect(lines(d).some((l) => l.includes("깨우기 신호만 보내고 종료"))).toBe(true);
  });

  it("잠금 실패 + 깨우기 실패여도 종료 결과는 같다(최선 노력 — 30초 안전망이 덮는다)", async () => {
    const { d } = deps({
      tryLock: vi.fn(async () => false),
      wake: vi.fn(async () => { throw new Error("connection lost"); }),
    });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: false, reason: "locked" });
    expect(lines(d).some((l) => l.includes("connection lost"))).toBe(true);
  });

  it("공급자가 정지 중이면 그 목록을 올려 보내고, 멈추는 것은 그 공급자 잡뿐이라고 안내한다", async () => {
    const { d } = deps({ loadPaused: vi.fn(async (): Promise<LlmProvider[]> => ["claude"]) });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: true, aborted: 0, paused: ["claude"] });
    const l = lines(d).find((x) => x.includes("한도 정지 중"));
    expect(l).toContain("claude");
    expect(l).toContain("Ollama·수확 잡은 계속");
  });

  it("좌초 0건·정지 없음이면 조용히 기동한다", async () => {
    const { d } = deps();
    await runDaemonStartup(d);
    expect(lines(d)).toEqual([]);
  });
});
