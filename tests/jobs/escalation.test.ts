/**
 * 어려우면 큰 모델로 다시(2026-11-26 — 사용자 "어려운 저자 검증이나 어려운 task가 있을 거고 굳이 astra로 돌릴 필요 없을 LLM 잡도 있을 거 같은데
 * 줄일 수 있으면 줄이는 것이 좋지" → "추천대로 해주고"). 호출 종류가 빠른 모델로 먼저 묻고, 답이 애매·없음·못 읽음이면 그 공급자의 **전역** 칸(큰 모델 — llm_policy,
 * 비면 CLI 기본 = codex gpt-6.2-astra · claude opus)으로 한 번 더 묻는다.
 * 층: ① 호출기가 strong 호출을 다시 물을 칸으로 ② 호출 추적(trackLlm)이 canEscalate·callStrong과 "큰 모델로 다시" 수(llmEscalated)를 맡는다. 다시 물을 조건은 잡마다 파서 옆에 둔다.
 * 다시 물을 칸을 푸는 규칙은 호출 종류 정책(resolveCallPolicy)의 것이라 여기서 보지 않는다 — 전역 모델이 주 모델보다 클 때만 · 공급자를 바꿔 타면(routedCallPolicy) 없다는 것은
 * tests/jobs/call-policy.test.ts "큰 모델로 다시"·"멈춤 경로"가 핀한다(2026-12-06 최종 검토 — 잡 단위 정책은 이 칸을 싣지 않는다).
 */
import { describe, it, expect } from "vitest";
import { createLlmCaller, type LlmCallPolicy, type LlmRunEnv } from "@/jobs/llm-call";
import { trackLlm } from "@/jobs/runners/common";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { callPolicies, escalating, reply } from "./runners/ctx-fixture";

const RUN: LlmRunEnv = { cwd: "/x", isWin: false, codexExecutable: "/bin/codex", env: { HOME: "/u" } as unknown as NodeJS.ProcessEnv, outputFile: () => "/tmp/o.md" };
function harness() {
  const calls: string[] = [];
  const caller = createLlmCaller({ exec: (cmd) => { calls.push(cmd.label); return { text: "A", usage: null, answeredId: null }; }, run: RUN, log: () => {}, onLimit: () => {} });
  return { caller, calls };
}
/** 종류의 정책을 호출 조립이 읽는 모양으로 옮긴 것(toLlmCallPolicy) — codex sol 주 칸 · 폴백 없음 · 다시 물을 칸은 전역 칸(비어 CLI 기본). */
const pol = (over: Partial<LlmCallPolicy> = {}): LlmCallPolicy => ({
  provider: "codex", fallback: false, model: "gpt-6.2-sol", effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, escalation: { model: null, effort: null }, ...over,
});

describe("① 호출기 — strong 호출은 다시 물을 칸으로", () => {
  it("보통 호출은 주 칸(sol) · strong 호출은 다시 물을 칸(astra) — 답에 실제로 답한 모델이 실린다", async () => {
    const h = harness();
    const call = h.caller.forPolicy(pol());
    expect((await call("P", {})).model).toBe("gpt-6.2-sol");
    expect((await call("P", { strong: true })).model).toBe(CODEX_DEFAULT_MODEL);
    expect(h.calls).toEqual(["codex:gpt-6.2-sol", `codex:${CODEX_DEFAULT_MODEL}`]);
  });
  it("다시 물을 칸이 없으면 strong도 주 칸 그대로(러너는 canEscalate로 미리 거른다)", async () => {
    const h = harness();
    await h.caller.forPolicy(pol({ escalation: null }))("P", { strong: true });
    expect(h.calls).toEqual(["codex:gpt-6.2-sol"]);
  });
  it("잡 밖 호출(웹 질문)처럼 칸 자체가 없는 정책도 strong이 주 칸으로 간다", async () => {
    const h = harness();
    const noSlot = pol();
    delete noSlot.escalation; // 웹 질문의 전역 정책(globalCallPolicy)은 이 칸을 싣지 않는다
    await h.caller.forPolicy(noSlot)("P", { strong: true });
    expect(h.calls).toEqual(["codex:gpt-6.2-sol"]);
  });
});

describe("② 호출 추적 — canEscalate · callStrong · 큰 모델로 다시 수", () => {
  it("다시 물을 칸이 있는 종류는 canEscalate · callStrong은 strong 호출이고 llmEscalated와 공급자 칸을 함께 센다 · 도장은 마지막 답 · 종류는 호출마다 그대로", async () => {
    const seen: { kind: string; strong?: boolean }[] = [];
    const t = trackLlm({
      callPolicies: escalating("concept-sections"),
      callLlm: async (kind, _p, opts) => { seen.push({ kind, strong: opts.strong }); return reply("x", { provider: "codex", model: opts.strong ? "gpt-6.2-astra" : "gpt-6.2-sol" }); },
    });
    expect(t.canEscalate("concept-sections")).toBe(true);
    await t.call("concept-sections", "P");
    await t.callStrong("concept-sections", "P");
    expect(seen).toEqual([{ kind: "concept-sections", strong: undefined }, { kind: "concept-sections", strong: true }]);
    expect(t.counters()).toEqual({ llmClaude: 0, llmCodex: 2, llmFallbacks: 0, llmEscalated: 1 });
    expect(t.stamp()).toEqual({ provider: "codex", model: "gpt-6.2-astra" });
  });
  it("다시 물을 칸이 없는 종류는 canEscalate false — 같은 잡이 부르는 다른 종류가 켜져 있어도 종류마다 따로다", () => {
    const t = trackLlm({ callPolicies: escalating("suggest"), callLlm: async () => reply("x") });
    expect(t.canEscalate("suggest")).toBe(true);
    expect(t.canEscalate("note")).toBe(false);
    expect(trackLlm({ callPolicies: callPolicies(), callLlm: async () => reply("x") }).canEscalate("suggest")).toBe(false);
  });
});
