/**
 * curate 잡 러너 — runCurate 한 회차가 곧 runRound. 회차의 의미(후보·묶음·적용)는
 * tests/curate/run.test.ts가 지키므로 runCurate를 목으로 바꾸고 배선만 본다: 주입(embed·callLlm·shouldStop)·
 * 요약 → 카운터(called 0/1)·unitCount=호출 수·도장·한도 blocked·그 밖 failed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runCurate } from "@/curate/run";
import { LimitError } from "@/notes/llm-limit";
import { curateRunners } from "@/jobs/runners/curate";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

vi.mock("@/curate/run", async (orig) => ({
  ...(await orig<typeof import("@/curate/run")>()),
  runCurate: vi.fn(),
}));

const dummyDb = {};
// 이 리포는 clearMocks를 켜지 않는다(vitest.config.ts) — 회차 단위로 비운다(tests/curate/run.test.ts와 같은 규율).
beforeEach(() => { vi.clearAllMocks(); });

describe("curate 잡", () => {
  it("hasWork는 1 — 주기 판정은 스케줄러 몫", async () => {
    expect(await curateRunners.hasWork(mkCtx(dummyDb, "curate"))).toBe(1);
  });

  it("runRound = runCurate 한 회차 — 주입 통과·요약 칸이 카운터·unitCount=호출 수·실제 답한 공급자 도장", async () => {
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => {
      await deps.callLlm("P1");
      return { candidates: 3, called: true, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0 };
    });
    const llm = scriptedLlm(reply("{}", { provider: "codex", model: "gpt-x" }));
    const ctx = mkCtx(dummyDb, "curate", { callLlm: llm.fn });
    const r = await curateRunners.runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: {
        candidates: 3, called: 1, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0,
        llmClaude: 0, llmCodex: 1, llmFallbacks: 0,
      },
      provider: "codex", model: "gpt-x",
    });
    expect(llm.calls).toEqual([{ prompt: "P1", allowedTools: undefined }]);
    const deps = vi.mocked(runCurate).mock.calls[0][1];
    expect(deps.embed).toBe(ctx.embed);
    expect(deps.shouldStop).toBe(ctx.shouldStop);
  });

  it("후보 0이면 called 0·unitCount 0·도장 없음", async () => {
    vi.mocked(runCurate).mockResolvedValue({ candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 });
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "ok", unitCount: 0, counters: { called: 0, candidates: 0 } });
    expect(r.provider).toBeUndefined();
  });

  it("LimitError → blocked(0 칸·called 1 — 부르다 막힌 것)·공급자·재설정 시각", async () => {
    const at = new Date("2026-09-23T05:00:00Z");
    vi.mocked(runCurate).mockRejectedValue(new LimitError("claude", at, "usage limit"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "blocked", unitCount: 0, provider: "claude", resetAt: at, counters: { called: 1, calls: 0, candidates: 0 } });
  });

  it("그 밖의 예외 → failed + error", async () => {
    vi.mocked(runCurate).mockRejectedValue(new Error("임베딩 고장"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "failed", unitCount: 0 });
    expect(r.error).toContain("임베딩 고장");
  });
});
