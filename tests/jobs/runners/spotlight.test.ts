/**
 * spotlight 잡 러너 — runSpotlight 한 회차가 곧 runRound. 회차의 의미는 tests/spotlight/run.test.ts가 지키므로
 * runSpotlight·spotlightHasWork를 목으로 바꾸고 배선만 본다: hasWork 0/1 · 요약 → 카운터(failedCollectors는 수) ·
 * unitCount 1(링에 회차 수) · 수집기 일부 실패 = ok + lastError(마지막 실패 수집기와 사유) · 전부 실패 = failed · 예외 = failed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runSpotlight, spotlightHasWork, type SpotlightRunSummary } from "@/spotlight/run";
import { COLLECTORS } from "@/spotlight/collectors";
import { spotlightRunners } from "@/jobs/runners/spotlight";
import { refreshInterestProfile } from "@/recommend/profile";
import { mkCtx } from "./ctx-fixture";

vi.mock("@/spotlight/run", async (orig) => ({
  ...(await orig<typeof import("@/spotlight/run")>()),
  runSpotlight: vi.fn(),
  spotlightHasWork: vi.fn(),
}));
// 말단 곁일 — 관심 모델 매일 갱신(추천 스펙 §5). 회차 결과를 바꾸지 않는다.
vi.mock("@/recommend/profile", () => ({ refreshInterestProfile: vi.fn() }));

const dummyDb = {};
beforeEach(() => { vi.clearAllMocks(); });

const summary = (over: Partial<SpotlightRunSummary> = {}): SpotlightRunSummary => ({
  collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: [], ...over,
});

describe("spotlight 잡", () => {
  it("hasWork — 원천 판정 참이면 1, 거짓이면 0", async () => {
    vi.mocked(spotlightHasWork).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await spotlightRunners.hasWork(mkCtx(dummyDb, "spotlight"))).toBe(1);
    expect(await spotlightRunners.hasWork(mkCtx(dummyDb, "spotlight"))).toBe(0);
    expect(vi.mocked(spotlightHasWork).mock.calls[0][0]).toBe(dummyDb);
  });

  it("runRound = runSpotlight 한 회차 — counters·unitCount 1·완료 로그", async () => {
    vi.mocked(runSpotlight).mockResolvedValue(summary());
    const ctx = mkCtx(dummyDb, "spotlight");
    const r = await spotlightRunners.runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: { collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: 0 },
    });
    expect(vi.mocked(runSpotlight).mock.calls[0][0]).toBe(dummyDb);
    expect(vi.mocked(runSpotlight).mock.calls[0][1].collectors).toBeUndefined(); // 기본 COLLECTORS
    expect(ctx.logs.some((l) => l.includes("스포트라이트"))).toBe(true);
  });

  it("수집기 일부 실패 = ok(격리) + lastError(마지막 실패 수집기와 사유) · 실패마다 로그 한 줄", async () => {
    vi.mocked(runSpotlight).mockImplementation(async (_db, deps) => {
      deps.onCollectorFailure?.("weekly_pick", new Error("first"));
      deps.onCollectorFailure?.("paper_events", new Error("boom"));
      return summary({ failedCollectors: ["weekly_pick", "paper_events"] });
    });
    const ctx = mkCtx(dummyDb, "spotlight");
    const r = await spotlightRunners.runRound!(ctx);
    expect(r).toMatchObject({ status: "ok", unitCount: 1, counters: { failedCollectors: 2 }, lastError: "수집기 paper_events: boom" });
    expect(r.error).toBeUndefined();
    expect(ctx.logs.some((l) => l.includes("weekly_pick") && l.includes("first"))).toBe(true);
    expect(ctx.logs.some((l) => l.includes("paper_events") && l.includes("boom"))).toBe(true);
  });

  it("수집기 전부 실패 = failed(백오프 대상) — 사유는 마지막 실패", async () => {
    vi.mocked(runSpotlight).mockImplementation(async (_db, deps) => {
      for (const c of COLLECTORS) deps.onCollectorFailure?.(c.name, new Error("db down"));
      return summary({ collected: 0, kept: 0, inserted: 0, updated: 0, expired: 0, failedCollectors: COLLECTORS.map((c) => c.name) });
    });
    const r = await spotlightRunners.runRound!(mkCtx(dummyDb, "spotlight"));
    expect(r).toMatchObject({ status: "failed", unitCount: 0, counters: { failedCollectors: COLLECTORS.length } });
    expect(r.error).toBe(`수집기 전부 실패(${COLLECTORS.length}) — ${COLLECTORS[COLLECTORS.length - 1].name}: db down`);
  });

  it("성공 회차 끝에 관심 모델을 갱신한다(ctx.embed 그대로) — 갱신이 실패해도 회차는 ok·결과 그대로, 로그 한 줄", async () => {
    vi.mocked(runSpotlight).mockResolvedValue(summary());
    const ctx = mkCtx(dummyDb, "spotlight");
    await spotlightRunners.runRound!(ctx);
    expect(vi.mocked(refreshInterestProfile)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(refreshInterestProfile).mock.calls[0][0]).toBe(dummyDb);
    expect(vi.mocked(refreshInterestProfile).mock.calls[0][2]).toEqual({ embed: ctx.embed });

    vi.mocked(refreshInterestProfile).mockRejectedValueOnce(new Error("ollama down"));
    const ctx2 = mkCtx(dummyDb, "spotlight");
    const r = await spotlightRunners.runRound!(ctx2);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: { collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: 0 },
    });
    expect(ctx2.logs).toContain("관심 모델 갱신 실패: ollama down");
  });

  it("회차가 실패하면 관심 모델을 갱신하지 않는다", async () => {
    vi.mocked(runSpotlight).mockRejectedValue(new Error("db down"));
    await spotlightRunners.runRound!(mkCtx(dummyDb, "spotlight"));
    expect(vi.mocked(refreshInterestProfile)).not.toHaveBeenCalled();
  });

  it("회차가 던지면 failed + 사유(러너는 던지지 않는다)", async () => {
    vi.mocked(runSpotlight).mockRejectedValue(new Error("db down"));
    const r = await spotlightRunners.runRound!(mkCtx(dummyDb, "spotlight"));
    expect(r).toEqual({ status: "failed", unitCount: 0, counters: {}, error: "db down" });
  });
});
