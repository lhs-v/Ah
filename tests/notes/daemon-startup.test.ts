/**
 * T9 — 데몬 기동 순서(스펙 §7.3): 잠금 → 좌초 회차 종결 → 정책(paused면 대기로).
 * I/O를 전부 주입받는 조각이라 실제 연결·LISTEN 없이 순서와 분기를 못박을 수 있다
 * (실 LISTEN·advisory lock은 테스트하지 않는다 — 코디네이터 실측).
 */
import { describe, it, expect, vi } from "vitest";
import { runDaemonStartup, type DaemonStartupDeps } from "@/notes/daemon-startup";

const deps = (over: Partial<DaemonStartupDeps> = {}) => {
  const calls: string[] = [];
  const d: DaemonStartupDeps = {
    tryLock: vi.fn(async () => { calls.push("tryLock"); return true; }),
    notifyRunNow: vi.fn(async () => { calls.push("notifyRunNow"); }),
    abortUnfinishedRuns: vi.fn(async () => { calls.push("abort"); return 0; }),
    loadPaused: vi.fn(async () => { calls.push("loadPaused"); return false; }),
    log: vi.fn(),
    ...over,
  };
  return { d, calls };
};

describe("runDaemonStartup", () => {
  it("잠금 성공 → 좌초 종결 → 정책 로드 순서로 진행한다", async () => {
    const { d, calls } = deps({ abortUnfinishedRuns: vi.fn(async () => 3) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: true, aborted: 3, paused: false });
    expect(calls).toEqual(["tryLock", "loadPaused"]); // abort는 override라 calls에 안 실린다
    expect(d.abortUnfinishedRuns).toHaveBeenCalledOnce();
    expect(d.notifyRunNow).not.toHaveBeenCalled();
  });

  it("잠금 실패 → run_now 신호를 보내고 끝난다(수동 실행이 데몬을 깨우는 손잡이 — §7.2)", async () => {
    const { d } = deps({ tryLock: vi.fn(async () => false) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: false, reason: "locked" });
    expect(d.notifyRunNow).toHaveBeenCalledOnce();
    // 잠금을 못 쥐었으면 남의 회차를 닫지 않는다 — 살아 있는 데몬의 진행 중 행을 aborted로 덮으면 거짓 이력.
    expect(d.abortUnfinishedRuns).not.toHaveBeenCalled();
    expect(d.loadPaused).not.toHaveBeenCalled();
  });

  it("잠금 실패 + 알림 실패여도 종료 결과는 같다(깨우기는 최선 노력 — 30초 안전망이 덮는다)", async () => {
    const { d } = deps({
      tryLock: vi.fn(async () => false),
      notifyRunNow: vi.fn(async () => { throw new Error("connection lost"); }),
    });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: false, reason: "locked" });
  });

  it("정책이 일시정지면 paused=true로 올려 보낸다(대기 상태로 진입 — §8.3)", async () => {
    const { d } = deps({ loadPaused: vi.fn(async () => true) });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: true, aborted: 0, paused: true });
  });

  it("좌초 종결이 0건이면 그 로그를 남기지 않는다(조용한 기동)", async () => {
    const { d } = deps();
    await runDaemonStartup(d);
    const lines = (d.log as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]);
    expect(lines.some((l) => l.includes("aborted"))).toBe(false);
  });
});
