/**
 * curate 잡 러너 — runCurate 한 회차가 곧 runRound. 회차의 의미(후보·묶음·적용)는
 * tests/curate/run.test.ts가 지키므로 runCurate를 목으로 바꾸고 배선만 본다: 주입(embed·callLlm·shouldStop)·
 * 요약 → 카운터(called 0/1)·unitCount=호출 수·도장·한도 blocked·그 밖 failed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runCurate } from "@/curate/run";
import { kindCallsTotal } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { EMBED_DOWN_REASON, curateRunners, isConnectionRefused } from "@/jobs/runners/curate";
import { mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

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
      return { candidates: 3, called: true, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 149 };
    });
    const llm = scriptedLlm(reply("{}", { provider: "codex", model: "gpt-x" }));
    const ctx = mkCtx(dummyDb, "curate", { callLlm: llm.fn });
    const r = await curateRunners.runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: {
        candidates: 3, called: 1, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0,
        freshRemaining: 149,
        llmClaude: 0, llmCodex: 1, llmFallbacks: 0,
      },
      provider: "codex", model: "gpt-x",
      // 종류별 기록(호출 종류 설계 §6) — 한 회차가 한 단위다: 개념 목록 정리 종류에 호출 1 · 단위 1
      kinds: { curate: { calls: 1, byModel: { "codex:gpt-x": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } },
    });
    expect(llm.calls).toEqual([{ kind: "curate", prompt: "P1", allowedTools: undefined }]); // 호출 종류 = 개념 목록 정리
    const deps = vi.mocked(runCurate).mock.calls[0][1];
    // embed는 ctx.embed를 감싼다(B4 — 회차를 끝낸 예외가 임베딩 호출의 것인지 알아보려고) — 값은 그대로 통과한다.
    expect(await deps.embed("t")).toEqual([1, 0, 0]);
    expect(deps.shouldStop).toBe(ctx.shouldStop);
  });

  it("후보 0이면 called 0·unitCount 0·도장 없음", async () => {
    vi.mocked(runCurate).mockResolvedValue({ candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 0 });
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "ok", unitCount: 0, counters: { called: 0, candidates: 0 } });
    expect(r.provider).toBeUndefined();
  });

  /**
   * embed-fix — 임베딩을 건너뛴 회차는 **ok**다(partial이 아니다). partial은 ok가 아니라 주기(7일)가 계속
   * 도래한 채 1단계 대기(1h)만 받으므로(backoff.ts) 영구히 실패하는 개념 하나가 매시간 LLM 회차를 다시 연다.
   * 수확 러너의 "결정적 실패는 counters로만 남기고 ok"와 같은 판단이다. 이름·사유는 로그 줄(건마다)과
   * lastError(마지막 건 — 이력 "마지막 실패:")로. error는 "행 전체가 예외로 끝났다"는 키라 ok 회차에 싣지 않는다.
   */
  it("임베딩 건너뜀이 있으면 ok + embedFailed 카운터 · 이름과 사유는 로그(건마다)와 lastError(마지막 건) — error 키 없음", async () => {
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => {
      deps.onEmbedFailure?.({ kind: "method", id: "m-1", name: "Fine-tuning", error: "ollama embed 500: too long" });
      deps.onEmbedFailure?.({ kind: "task", id: "t-1", name: "Reasoning", error: "빈 임베딩 응답" });
      return { candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 2, freshRemaining: 0 };
    });
    const ctx = mkCtx(dummyDb, "curate");
    const r = await curateRunners.runRound!(ctx);
    expect(r).toMatchObject({ status: "ok", counters: { embedFailed: 2 } });
    expect(r).not.toHaveProperty("error");
    // "임베딩 건너뜀 N건 — " 접두 없음: 같은 이력 줄의 카운터 "임베딩 건너뜀 N"과 겹치고 80자 절단을 먹는다.
    expect(r.lastError).toBe("태스크 앵커 Reasoning: 빈 임베딩 응답");
    expect(ctx.logs).toContain("임베딩 건너뜀 — 개념 Fine-tuning: ollama embed 500: too long");
    expect(ctx.logs).toContain("임베딩 건너뜀 — 태스크 앵커 Reasoning: 빈 임베딩 응답");
  });

  it("건너뜀이 없으면 error·lastError 칸이 없다", async () => {
    vi.mocked(runCurate).mockResolvedValue({ candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 0 });
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).not.toHaveProperty("error");
    expect(r).not.toHaveProperty("lastError");
  });

  it("LimitError → blocked(0 칸·called 1 — 부르다 막힌 것)·공급자·재설정 시각", async () => {
    const at = new Date("2026-09-23T05:00:00Z");
    vi.mocked(runCurate).mockRejectedValue(new LimitError("claude", at, "usage limit"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "blocked", unitCount: 0, provider: "claude", resetAt: at, counters: { called: 1, calls: 0, candidates: 0 } });
    // 안 본 개념 남은 수는 DB를 다시 세어 싣는다 — 못 세면(여기 dummyDb) 칸을 싣지 않는다(0으로 지어내지 않는다).
    expect(r.counters).not.toHaveProperty("freshRemaining");
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError) → blocked · blocker paused · 공급자·재설정 시각 칸 없음(데몬이 정지를 다시 쓰지 않는다)", async () => {
    vi.mocked(runCurate).mockRejectedValue(new ProviderPausedError("claude", new Date("2026-09-23T05:00:00Z"), "개념 목록 정리 — 쓸 공급자가 정지 중이다(claude ~… · 폴백 없음)"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "blocked", unitCount: 0, blocker: "paused", counters: { called: 1, calls: 0, candidates: 0 }, error: expect.stringContaining("쓸 공급자가 정지 중이다") });
    expect(r).not.toHaveProperty("provider");
    expect(r).not.toHaveProperty("resetAt");
  });

  it("LimitError → blocked여도 안 본 개념 남은 수는 DB에서 세어 싣는다", async () => {
    vi.mocked(runCurate).mockRejectedValue(new LimitError("claude", null, "usage limit"));
    const countingDb = { select: () => ({ from: () => ({ where: async () => [{ n: 41 }] }) }) };
    const r = await curateRunners.runRound!(mkCtx(countingDb, "curate"));
    expect(r).toMatchObject({ status: "blocked", counters: { called: 1, freshRemaining: 41 } });
  });

  // 2026-10-19 B4 — 아침 8시대 curate 4회가 임베딩 `fetch failed`(Ollama 안 떠 있음)로 failed가 됐다. 회차의 고장이 아니라 바깥 서버의 부재다.
  it("임베딩 서버 연결 거부(fetch failed · ECONNREFUSED) → blocked(막힘) · blocker embed · 사유 '임베딩 서버(Ollama) 연결 안 됨' · LLM 공급자 칸 없음", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), { code: "ECONNREFUSED" }) });
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => { await deps.embed("Fine-tuning"); throw new Error("닿지 않는 줄"); });
    const ctx = mkCtx(dummyDb, "curate", { embed: async () => { throw refused; } });
    const r = await curateRunners.runRound!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitCount: 0, blocker: "embed", counters: { called: 0, calls: 0 } });
    // 2026-11-27부터 실패 사유가 감싼 원인(cause)을 앞에 싣는다(formatRunError) — "fetch failed"만이 아니라 어느 주소가 거절했는지까지.
    expect(r.error).toBe(`${EMBED_DOWN_REASON} — connect ECONNREFUSED 127.0.0.1:11434 — fetch failed`);
    expect(r).not.toHaveProperty("provider"); // 한도가 아니다 — 데몬이 LLM 공급자를 정지할 재료가 없다
    expect(ctx.logs.some((l) => l.startsWith(`막힘 큐레이션: ${EMBED_DOWN_REASON}`))).toBe(true);

    // 서버는 떠 있고 응답이 실패(500)면 종전대로 failed — 연결 거부만 가른다.
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => { await deps.embed("x"); return undefined as never; });
    const r500 = await curateRunners.runRound!(mkCtx(dummyDb, "curate", { embed: async () => { throw new Error("ollama embed 500: too long"); } }));
    expect(r500).toMatchObject({ status: "failed" });
    expect(isConnectionRefused(new Error("ollama embed 500: too long"))).toBe(false);
    expect(isConnectionRefused(new TypeError("fetch failed"))).toBe(true);
  });

  it("그 밖의 예외 → failed + error", async () => {
    vi.mocked(runCurate).mockRejectedValue(new Error("임베딩 고장"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "failed", unitCount: 0 });
    expect(r.error).toContain("임베딩 고장");
  });

  // 종류별 기록(호출 종류 설계 §6) — 회차가 어떻게 끝나든 그 전에 답이 온 호출은 종류의 칸에 세고(합 = llmClaude + llmCodex), 한도로 막힌 회차는 실패로 세지 않는다.
  it("종류별 기록 — 한도로 막힌 회차는 답이 온 호출만 세고 실패 0 · 예외로 끝난 회차는 단위 실패 1 · 호출을 안 한 회차는 칸이 비어 있다", async () => {
    const summary = { candidates: 3, called: true, calls: 2, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 0 };
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => { await deps.callLlm("P1"); await deps.callLlm("P2"); return summary; });
    const blocked = await curateRunners.runRound!(mkCtx(dummyDb, "curate", { callLlm: scriptedLlm(reply("{}"), () => { throw new LimitError("claude", null, "usage limit"); }).fn }));
    expect(blocked).toMatchObject({ status: "blocked", counters: { llmClaude: 1 } });
    expect(blocked.kinds).toEqual({ curate: { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } });

    vi.mocked(runCurate).mockImplementation(async (_db, deps) => { await deps.callLlm("P1"); throw new Error("적용 중 고장"); });
    const failed = await curateRunners.runRound!(mkCtx(dummyDb, "curate", { callLlm: scriptedLlm(reply("{}")).fn }));
    expect(failed).toMatchObject({ status: "failed", counters: { llmClaude: 1 } });
    expect(failed.kinds).toEqual({ curate: { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 1, unreadable: 0, ...noUsage() } });
    expect(kindCallsTotal(failed.kinds)).toBe(llmCallsOf(failed.counters));

    vi.mocked(runCurate).mockResolvedValue({ ...summary, candidates: 0, called: false, calls: 0 });
    expect((await curateRunners.runRound!(mkCtx(dummyDb, "curate"))).kinds ?? {}).toEqual({});
  });

  // 큐레이션은 묶음마다 답을 파싱한다 — 못 읽은 묶음(runCurate 요약의 unreadable = 파서 unreadable)은 종류별 기록의 못 읽은 답으로도 선다(다시 물을 칸이 없는 종류라 첫 답이 최종 답이다).
  // 회차는 ok다(그 묶음은 다음 회차가 다시 본다) — 못 읽은 답은 회차의 결과(unitsFailed)와 따로 센다.
  it("종류별 기록 — 못 읽은 묶음 수가 못 읽은 답으로 선다(회차 상태와 따로) · 읽은 묶음만 있으면 0", async () => {
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => {
      await deps.callLlm("P1"); await deps.callLlm("P2"); await deps.callLlm("P3");
      return { candidates: 9, called: true, calls: 3, unreadable: 2, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 0 };
    });
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate", { callLlm: scriptedLlm(reply("{}")).fn }));
    expect(r).toMatchObject({ status: "ok", counters: { calls: 3, unreadable: 2 } });
    expect(r.kinds).toEqual({ curate: { calls: 3, byModel: { "claude:sonnet": 3 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 2, ...noUsage() } });
    expect(r.kinds!.curate!.unreadable).toBe(r.counters.unreadable); // 잡 요약의 "출력 못 읽음"과 같은 수

    vi.mocked(runCurate).mockImplementation(async (_db, deps) => {
      await deps.callLlm("P1");
      return { candidates: 3, called: true, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0, freshRemaining: 0 };
    });
    expect((await curateRunners.runRound!(mkCtx(dummyDb, "curate", { callLlm: scriptedLlm(reply("{}")).fn }))).kinds!.curate!.unreadable).toBe(0);
  });
});
