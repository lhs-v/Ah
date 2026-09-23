/**
 * 러너 공용 조각 — 실제 답한 공급자 집계(provenance §3)·한도 단위 결과·잡별 단위 억제.
 * 러너 다섯이 전부 이 조각을 거치므로 여기서 한 번 핀하면 각 러너 테스트는 배선만 본다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { LimitError } from "@/notes/llm-limit";
import {
  trackLlm, replyLabel, replyModel, replyEffort, blockedUnit, limitReason, emptyUnit, isEmptyUnit,
} from "@/jobs/runners/common";
import { unitCooldown, clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { reply, scriptedLlm } from "./ctx-fixture";

beforeEach(() => { clearUnitCooldowns(); });

describe("trackLlm — 실제 답한 공급자를 센다", () => {
  it("공급자별 호출 수·폴백 수 · 도장은 마지막 답의 공급자·모델 · 도구 인자는 그대로 통과", async () => {
    const llm = scriptedLlm(reply("a"), reply("b", { provider: "codex", model: null, fellBack: true }));
    const t = trackLlm({ callLlm: llm.fn });
    expect(t.stamp()).toEqual({}); // 호출 전엔 도장이 없다(blocked·빈손 단위가 공급자를 지어내지 않는다)
    expect(await t.text("p1", ["WebSearch"])).toBe("a");
    expect((await t.call("p2")).provider).toBe("codex");
    expect(t.counters()).toEqual({ llmClaude: 1, llmCodex: 1, llmFallbacks: 1 });
    expect(t.stamp()).toEqual({ provider: "codex", model: CODEX_DEFAULT_MODEL });
    expect(llm.calls).toEqual([
      { prompt: "p1", allowedTools: ["WebSearch"] },
      { prompt: "p2", allowedTools: undefined },
    ]);
  });

  it("라벨은 providerLabel 형식 — null 모델·effort는 각 CLI 센티널", () => {
    expect(replyLabel(reply("", { model: "sonnet" }))).toBe("claude:sonnet");
    expect(replyLabel(reply("", { model: null }))).toBe(`claude:${CLI_DEFAULT}`);
    expect(replyLabel(reply("", { provider: "codex", model: "gpt-x" }))).toBe("codex:gpt-x");
    expect(replyModel(reply("", { provider: "codex", model: null }))).toBe(CODEX_DEFAULT_MODEL);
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

  it("빈손 단위는 unitId가 빈 문자열이다", () => {
    expect(emptyUnit()).toEqual({ status: "ok", unitId: "", counters: {} });
    expect(isEmptyUnit(emptyUnit())).toBe(true);
    expect(isEmptyUnit({ status: "ok", unitId: "x", counters: {} })).toBe(false);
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
