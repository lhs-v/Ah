/**
 * 어려우면 큰 모델로 다시(2026-11-26 — 사용자 "어려운 저자 검증이나 어려운 task가 있을 거고 굳이 astra로 돌릴 필요 없을 LLM 잡도 있을 거 같은데
 * 줄일 수 있으면 줄이는 것이 좋지" → "추천대로 해주고"). 잡이 빠른 모델(job_policy.model)로 먼저 묻고, 답이 애매·없음·못 읽음이면 그 공급자의
 * **전역** 칸(큰 모델 — llm_policy, 비면 CLI 기본 = codex gpt-6.2-astra)으로 한 번 더 묻는다.
 * 층: ① 정책이 다시 물을 칸을 푼다(escalation) ② 호출기가 strong 호출을 그 칸으로 ③ 공급자를 바꿔 타면(routedPolicy) 다시 묻기는 없다
 * ④ 호출 추적(trackLlm)이 canEscalate·callStrong과 "큰 모델로 다시" 수(llmEscalated)를 맡는다. 다시 물을 조건은 잡마다 파서 옆에 둔다.
 */
import { describe, it, expect } from "vitest";
import { resolveJobPolicy, type EffectiveJobPolicy } from "@/jobs/policy";
import { JOB_META } from "@/jobs/registry-meta";
import { createLlmCaller, type LlmRunEnv } from "@/jobs/llm-call";
import { routedPolicy } from "@/jobs/loop";
import { trackLlm } from "@/jobs/runners/common";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { LLM_POLICY, callPolicies, escalating, jobPolicy, reply } from "./runners/ctx-fixture";

const llm = { ...LLM_POLICY, provider: "codex" as const };
const row = (over: { provider?: "claude" | "codex" | null; model?: string | null; effort?: string | null } = {}) => ({
  jobId: "enrich" as const, enabled: true, perHour: null, intervalDays: null, manualRequestedAt: null,
  updatedAt: new Date("2026-11-26T00:00:00Z"), provider: null, model: null, effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, ...over,
});

describe("① 정책 — 다시 물을 칸(escalation)", () => {
  it("잡이 주 공급자의 모델을 빠른 모델로 덮어쓰면 = 그 공급자의 전역 칸(비면 CLI 기본 — codex는 gpt-6.2-astra)", () => {
    const p = resolveJobPolicy(JOB_META.enrich, row({ provider: "codex", model: "gpt-6.2-sol" }), llm);
    expect(p.model).toBe("gpt-6.2-sol");
    expect(p.escalation).toEqual({ model: null, effort: null });
    const withGlobal = resolveJobPolicy(JOB_META.enrich, row({ provider: "codex", model: "gpt-6.2-sol" }), { ...llm, codexModel: "gpt-6.2-astra", codexEffort: "high" });
    expect(withGlobal.escalation).toEqual({ model: "gpt-6.2-astra", effort: "high" });
  });
  it("덮어쓰지 않았거나 · 덮어쓴 모델이 전역 모델과 같거나 · 공급자를 안 쓰는 잡이면 없다(null)", () => {
    expect(resolveJobPolicy(JOB_META.enrich, undefined, llm).escalation).toBeNull();
    expect(resolveJobPolicy(JOB_META.enrich, row({ provider: "codex", model: null }), llm).escalation).toBeNull();
    expect(resolveJobPolicy(JOB_META.enrich, row({ provider: "codex", model: CODEX_DEFAULT_MODEL }), llm).escalation).toBeNull();
    expect(resolveJobPolicy(JOB_META.enrich, row({ provider: "codex", model: "gpt-6.2-sol" }), { ...llm, codexModel: "gpt-6.2-sol" }).escalation).toBeNull();
    expect(resolveJobPolicy(JOB_META.s2, row({ provider: "codex", model: "gpt-6.2-sol" }), llm).escalation).toBeNull();
  });
});

const RUN: LlmRunEnv = { cwd: "/x", isWin: false, codexExecutable: "/bin/codex", env: { HOME: "/u" } as unknown as NodeJS.ProcessEnv, outputFile: () => "/tmp/o.md" };
function harness() {
  const calls: string[] = [];
  const caller = createLlmCaller({ exec: (cmd) => { calls.push(cmd.label); return { text: "A", usage: null, answeredId: null }; }, run: RUN, log: () => {}, onLimit: () => {} });
  return { caller, calls };
}
const pol = (over: Partial<EffectiveJobPolicy> = {}): EffectiveJobPolicy =>
  jobPolicy("enrich", { provider: "codex", model: "gpt-6.2-sol", fallback: false, fallbackProvider: null, escalation: { model: null, effort: null }, ...over });

describe("② 호출기 — strong 호출은 다시 물을 칸으로", () => {
  it("보통 호출은 잡의 칸(sol) · strong 호출은 전역 칸(astra) — 답에 실제로 답한 모델이 실린다", async () => {
    const h = harness();
    const call = h.caller.forPolicy(pol());
    expect((await call("P", {})).model).toBe("gpt-6.2-sol");
    expect((await call("P", { strong: true })).model).toBe(CODEX_DEFAULT_MODEL);
    expect(h.calls).toEqual(["codex:gpt-6.2-sol", `codex:${CODEX_DEFAULT_MODEL}`]);
  });
  it("다시 물을 칸이 없으면 strong도 잡의 칸 그대로(러너는 canEscalate로 미리 거른다)", async () => {
    const h = harness();
    await h.caller.forPolicy(pol({ escalation: null }))("P", { strong: true });
    expect(h.calls).toEqual(["codex:gpt-6.2-sol"]);
  });
});

describe("③ 라우팅 — 다른 공급자로 바꿔 타면 다시 묻기는 없다", () => {
  it("주 공급자가 정지라 반대편으로 → escalation null · 같은 공급자면 그대로", () => {
    const p = pol();
    const routed = routedPolicy(p, llm, "claude", new Date("2026-11-26T00:00:00Z"));
    expect(routed.provider).toBe("claude");
    expect(routed.escalation).toBeNull();
    expect(routedPolicy(p, llm, "codex", new Date("2026-11-26T00:00:00Z"))).toBe(p);
  });
});

describe("④ 호출 추적 — canEscalate · callStrong · 큰 모델로 다시 수", () => {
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
