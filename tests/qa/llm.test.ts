/**
 * 웹 LLM 호출(src/qa/llm.ts — 2026-09-24 LLM 스택 통합): 전역 정책 그대로 · 정지 라우팅은 데몬과 한 벌 · system은 프롬프트 앞.
 * 실행(CLI)은 forPolicy 주입으로 막는다 — 여기서 claude/codex를 실제로 부르면 안 된다.
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { saveLlmPolicy, pauseProvider, globalCallPolicy, loadLlmPolicy } from "@/jobs/policy";
import { createQaCall, composeQaPrompt } from "@/qa/llm";
import type { LlmCallPolicy } from "@/jobs/llm-call";
import type { LlmReply } from "@/jobs/runners/types";

const NOW = new Date("2026-09-24T03:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

function fakeForPolicy(seen: { policy: LlmCallPolicy; prompt: string }[], reply: Partial<LlmReply> = {}) {
  return (policy: LlmCallPolicy) => async (prompt: string): Promise<LlmReply> => {
    seen.push({ policy, prompt });
    return { text: "답", provider: policy.provider, model: policy.model, effort: policy.effort, fellBack: false, ...reply };
  };
}

describe("globalCallPolicy — 잡 밖 호출의 정책은 전역 칸 그대로 + 폴백 칸은 반대편 전역 칸", () => {
  it("codex 주·폴백 켜짐 → 폴백 칸은 claude의 전역 모델·effort", async () => {
    const db = await createTestDb();
    const llm = await saveLlmPolicy(db, {
      provider: "codex", fallback: true, codexModel: "gpt-6.2-sol", codexEffort: "high", claudeModel: "opus", claudeEffort: "max",
    });
    expect(globalCallPolicy(llm)).toEqual({
      provider: "codex", fallback: true, model: "gpt-6.2-sol", effort: "high",
      fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "max",
    });
  });
  it("폴백 끔이면 폴백 칸 셋 null", async () => {
    const db = await createTestDb();
    const llm = await saveLlmPolicy(db, { provider: "claude", fallback: false, claudeModel: "sonnet" });
    expect(globalCallPolicy(llm)).toMatchObject({ provider: "claude", fallback: false, model: "sonnet", fallbackProvider: null, fallbackModel: null, fallbackEffort: null });
  });
});

describe("createQaCall", () => {
  it("system + 본문을 한 프롬프트로 합쳐 전역 정책 공급자에게 보내고 {text, provider, model}을 돌려준다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", codexModel: "gpt-6.2-astra", codexEffort: "low" });
    const seen: { policy: LlmCallPolicy; prompt: string }[] = [];
    const call = createQaCall(db, { forPolicy: fakeForPolicy(seen), now: () => NOW });
    const out = await call({ system: "한국어로 답한다.", prompt: "질문" });
    expect(out).toEqual({ text: "답", provider: "codex", model: "gpt-6.2-astra" });
    expect(seen).toHaveLength(1);
    expect(seen[0].prompt).toBe(composeQaPrompt({ system: "한국어로 답한다.", prompt: "질문" }));
    expect(seen[0].prompt.startsWith("한국어로 답한다.\n\n질문")).toBe(true);
    expect(seen[0].policy).toMatchObject({ provider: "codex", model: "gpt-6.2-astra", effort: "low" });
  });

  it("주 공급자가 정지면 폴백 공급자를 주로(전역 칸) 쓰고 폴백은 끈다 — 데몬 routedPolicy와 한 벌", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallback: true, claudeModel: "opus", codexModel: "gpt-6.2-sol", codexEffort: "medium" });
    await pauseProvider(db, "claude", later(3_600_000), NOW);
    const seen: { policy: LlmCallPolicy; prompt: string }[] = [];
    const call = createQaCall(db, { forPolicy: fakeForPolicy(seen), now: () => NOW });
    const out = await call({ system: "s", prompt: "p" });
    expect(out.provider).toBe("codex");
    expect(seen[0].policy).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "medium", fallback: false });
  });

  it("둘 다 정지면 실행 없이 안내 오류(사용자가 /status/jobs에서 재개)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallback: true });
    await pauseProvider(db, "claude", later(3_600_000), NOW);
    await pauseProvider(db, "codex", later(3_600_000), NOW);
    const forPolicy = vi.fn(fakeForPolicy([]));
    const call = createQaCall(db, { forPolicy, now: () => NOW });
    await expect(call({ system: "s", prompt: "p" })).rejects.toThrow(/정지 중/);
    expect(forPolicy).not.toHaveBeenCalled();
    // 정지 시각이 지나면 다시 간다(경계 — isPaused 한 벌)
    const later2 = createQaCall(db, { forPolicy: fakeForPolicy([]), now: () => later(3_600_001) });
    await expect(later2({ system: "s", prompt: "p" })).resolves.toMatchObject({ provider: "claude" });
    expect((await loadLlmPolicy(db)).pausedClaudeUntil).not.toBeNull(); // 자동 재개는 판정이지 행 갱신이 아니다
  });
});
