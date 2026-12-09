/**
 * 러너 공용 조각 — 실제 답한 공급자 집계(provenance §3)·한도 단위 결과·잡별 단위 억제.
 * 러너 다섯이 전부 이 조각을 거치므로 여기서 한 번 핀하면 각 러너 테스트는 배선만 본다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import {
  trackLlm, replyLabel, replyModel, replyEffort, blockedUnit, blockedFields, limitReason, emptyUnit,
} from "@/jobs/runners/common";
import { unitCooldown, clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { callPolicies, escalating, reply, scriptedLlm } from "./ctx-fixture";

beforeEach(() => { clearUnitCooldowns(); });

describe("trackLlm — 실제 답한 공급자를 센다", () => {
  it("공급자별 호출 수·폴백 수 · 도장은 마지막 답의 공급자·모델 · 도구 인자는 그대로 통과", async () => {
    const llm = scriptedLlm(reply("a"), reply("b", { provider: "codex", model: null, fellBack: true }));
    const t = trackLlm({ callLlm: llm.fn, callPolicies: callPolicies() });
    expect(t.stamp()).toEqual({}); // 호출 전엔 도장이 없다(blocked·빈손 단위가 공급자를 지어내지 않는다)
    expect(await t.text("venue-place", "p1", ["WebSearch"])).toBe("a");
    expect((await t.call("curate", "p2")).provider).toBe("codex");
    expect(t.counters()).toEqual({ llmClaude: 1, llmCodex: 1, llmFallbacks: 1 });
    expect(t.stamp()).toEqual({ provider: "codex", model: CODEX_DEFAULT_MODEL });
    // 종류는 호출마다 그대로 통과한다 — 한 단위가 여러 종류를 부를 수 있다
    expect(llm.calls).toEqual([
      { kind: "venue-place", prompt: "p1", allowedTools: ["WebSearch"] },
      { kind: "curate", prompt: "p2", allowedTools: undefined },
    ]);
    expect(llm.kindsCalled).toEqual(["venue-place", "curate"]);
  });

  // 호출 종류 설계 §13.6 — agy 답은 llmAgy로 센다(codex로 세면 공급자별 수가 거짓말을 한다). 0이면 칸을 싣지 않는다(llmEscalated와 같은 규율 — agy를 안 쓰는 잡의 모양은 그대로).
  it("agy가 답한 호출은 llmAgy — codex 칸에 섞지 않는다 · 종류별 기록의 이름은 agy:<모델>", async () => {
    const llm = scriptedLlm(
      reply("a", { provider: "agy", model: "gemini-4-neon", effort: "medium" }),
      reply("b", { provider: "codex", model: "gpt-6.1-terra", fellBack: true }),
    );
    const t = trackLlm({ callLlm: llm.fn, callPolicies: callPolicies() });
    await t.call("venue-place", "p1");
    await t.call("venue-place", "p2");
    expect(t.counters()).toEqual({ llmClaude: 0, llmCodex: 1, llmAgy: 1, llmFallbacks: 1 });
    expect(t.kinds("ok")["venue-place"]?.byModel).toEqual({ "agy:gemini-4-neon": 1, "codex:gpt-6.1-terra": 1 });
    expect(trackLlm({ callLlm: scriptedLlm(reply("x")).fn, callPolicies: callPolicies() }).counters()).not.toHaveProperty("llmAgy");
  });

  it("canEscalate는 종류마다 — 그 종류의 정책에 다시 물을 칸이 있을 때만(JobCtx.callPolicies)", () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("x")).fn, callPolicies: escalating("note") });
    expect(t.canEscalate("note")).toBe(true);
    expect(t.canEscalate("suggest")).toBe(false); // 같은 잡이 이어 붙이는 종류여도 따로다
    expect(trackLlm({ callLlm: scriptedLlm(reply("x")).fn, callPolicies: callPolicies() }).canEscalate("note")).toBe(false);
  });

  it("라벨은 providerLabel 형식 — null 모델·effort는 각 CLI 센티널", () => {
    expect(replyLabel(reply("", { model: "sonnet" }))).toBe("claude:sonnet");
    expect(replyLabel(reply("", { model: null }))).toBe(`claude:${CLI_DEFAULT}`);
    expect(replyLabel(reply("", { provider: "codex", model: "gpt-x" }))).toBe("codex:gpt-x");
    expect(replyModel(reply("", { provider: "codex", model: null }))).toBe(CODEX_DEFAULT_MODEL);
    expect(replyLabel(reply("", { provider: "agy", model: "gemini-4-hydrogen" }))).toBe("agy:gemini-4-hydrogen");
    expect(replyModel(reply("", { provider: "agy", model: null }))).toBe("gemini-4-neon");
    expect(replyEffort(reply("", { effort: null }))).toBe(CLI_DEFAULT);
  });
});

describe("단위 결과 조각", () => {
  it("blockedUnit은 한도 난 공급자·재설정 시각을 싣는다(데몬 pauseProvider 재료)", () => {
    const at = new Date("2026-09-23T05:00:00Z");
    const r = blockedUnit("p1", new LimitError("codex", at, "usage limit"), { doneA: 1 });
    expect(r).toEqual({
      status: "blocked", unitId: "p1", counters: { doneA: 1 },
      provider: "codex", resetAt: at, error: "한도(codex · 재설정 2026-09-23T05:00:00.000Z)",
    });
    expect(limitReason(new LimitError("claude", null, "x"))).toBe("한도(claude · 재설정 미상)");
  });

  // 이미 정지 중이라 부르지 않은 막힘(ProviderPausedError)은 LimitError의 하위형이라 러너는 같은 자리에서 blocked로 받지만 한도가 아니다 — 공급자·재설정 시각 칸 없이 blocker로
  // 말해야 데몬이 정지를 다시 쓰지 않고(걸음 처음의 낡은 시각이 그 사이 [재개]를 덮는다) 이력에 가짜 한도 기록이 남지 않는다.
  it("blockedUnit·blockedFields — 진짜 한도는 공급자·재설정 시각 · 이미 정지 중이라 안 부른 막힘은 blocker paused(공급자 칸 없음 · 사유는 그 문장)", () => {
    const at = new Date("2026-09-23T05:00:00Z");
    const paused = new ProviderPausedError("codex", at, "개념 목록 정리 — 쓸 공급자가 정지 중이다(codex ~2026-09-23T05:00:00.000Z · 폴백 없음)");
    expect(blockedUnit("p1", paused, { doneA: 1 })).toEqual({ status: "blocked", unitId: "p1", counters: { doneA: 1 }, error: paused.message, blocker: "paused" });
    expect(blockedFields(paused)).toEqual({ error: paused.message, blocker: "paused" });
    expect(blockedFields(new LimitError("claude", null, "x"))).toEqual({ provider: "claude", resetAt: null, error: "한도(claude · 재설정 미상)" });
    expect(blockedFields(new LimitError("codex", at, "usage limit"))).toEqual({ provider: "codex", resetAt: at, error: "한도(codex · 재설정 2026-09-23T05:00:00.000Z)" });
  });

  it("빈손 단위는 unitId가 빈 문자열이다", () => {
    expect(emptyUnit()).toEqual({ status: "ok", unitId: "", counters: {} });
  });
});

describe("단위 억제 — 잡별 기억", () => {
  it("잡마다 따로 · clearUnitCooldowns(job)은 그 잡만 · 인자 없으면 전부", () => {
    const now = new Date();
    unitCooldown("note").add("p1", now);
    unitCooldown("enrich").add("method:m1", now);
    expect(unitCooldown("note").activeIds(now)).toEqual(["p1"]);
    expect(unitCooldown("suggest").activeIds(now)).toEqual([]);
    clearUnitCooldowns("note");
    expect(unitCooldown("note").size()).toBe(0);
    expect(unitCooldown("enrich").size()).toBe(1);
    clearUnitCooldowns();
    expect(unitCooldown("enrich").size()).toBe(0);
  });
});
