/**
 * 종류별 기록(호출 종류 설계 §6) — job_runs.summary.kinds의 한 벌. 순수 부분(src/jobs/kind-tally.ts — 합치기·합계·DB에서 읽기)과
 * 호출 추적기(runners/common.ts trackLlm.kinds)가 종류마다 센 값을 본다. 60분 묶음에 쌓이는 모습은 run-record.test.ts, 회차 줄은 summary.test.ts.
 *
 * 핀하는 것:
 *   ① 종류별 calls의 합 = llmClaude + llmCodex — 폴백이 답해도 · 큰 모델로 다시 물어도 · 답 없이 던진 호출이 섞여도(같은 호출을 두 곳에서 세지 않는다)
 *   ② byModel = **실제로 답한** "공급자:모델"(폴백이면 폴백 쪽 모델) · escalated = 큰 모델로 다시 · fallbacks = 폴백이 답한 호출
 *   ③ 단위는 그 종류를 **물은** 단위다 — 답이 오지 않은 호출(막힘·실행 오류)만 낸 단위도 그 종류의 단위 1이다(calls는 0)
 *   ④ 한도·이미 정지 중이라 안 부른 막힘(blocked)은 실패로 세지 않는다
 *   ⑤ unitsFailed = 단위 상태가 failed인 단위(잡의 unitsFailed와 같은 뜻) — 단위가 여러 종류를 물었으면 **실패했을 때 돌던 종류**(마지막으로 물은 종류)에만 센다
 *   ⑥ unreadable = 끝내 못 읽은 답의 수(파서가 못 통과) — 단위의 결과와 따로 센다(잡 요약의 파싱 실패와 같은 뜻)
 */
import { describe, it, expect } from "vitest";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { kindCallsTotal, mergeKindTallies, readKindTallies, type KindTallies, type KindTally } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { kindOutcomeOf, trackLlm } from "@/jobs/runners/common";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import type { LlmReply } from "@/jobs/runners/types";
import { callPolicies, escalating, reply, scriptedLlm } from "./runners/ctx-fixture";

const tally = (over: Partial<KindTally> = {}): KindTally =>
  ({ calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 0, unitsFailed: 0, unreadable: 0, ...over });

describe("mergeKindTallies · kindCallsTotal — 순수", () => {
  const a: KindTallies = {
    "author-identity": tally({ calls: 2, byModel: { "codex:gpt-6.1-terra": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, units: 1, unreadable: 1 }),
    curate: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }),
  };
  const b: KindTallies = {
    "author-identity": tally({ calls: 1, byModel: { "codex:gpt-6.1-terra": 1 }, fallbacks: 1, units: 1, unitsFailed: 1, unreadable: 2 }),
    "author-affiliation": tally({ calls: 1, byModel: { "claude:opus": 1 }, units: 1 }),
  };
  const merged: KindTallies = {
    "author-identity": { calls: 3, byModel: { "codex:gpt-6.1-terra": 2, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 1, units: 2, unitsFailed: 1, unreadable: 3 },
    "author-affiliation": tally({ calls: 1, byModel: { "claude:opus": 1 }, units: 1 }),
    curate: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }),
  };

  it("같은 종류는 칸마다 더하고 byModel은 모델 이름별로 더한다 · 한쪽에만 있는 종류는 그대로 · 입력은 바꾸지 않는다", () => {
    const before = structuredClone({ a, b });
    expect(mergeKindTallies(a, b)).toEqual(merged);
    expect({ a, b }).toEqual(before);
  });

  it("더하는 순서와 묶는 방식은 결과를 바꾸지 않는다(60분 묶음에 단위가 어떤 순서로 쌓여도 같다)", () => {
    const c: KindTallies = { curate: tally({ calls: 4, byModel: { "claude:sonnet": 3, "codex:gpt-6.2-astra": 1 }, escalated: 1, units: 2, unitsFailed: 1, unreadable: 1 }) };
    expect(mergeKindTallies(b, a)).toEqual(mergeKindTallies(a, b));
    expect(mergeKindTallies(mergeKindTallies(a, b), c)).toEqual(mergeKindTallies(a, mergeKindTallies(b, c)));
  });

  it("한쪽(또는 둘 다)이 없으면 다른 쪽의 사본이다 — 결과를 고쳐도 원본은 그대로", () => {
    expect(mergeKindTallies(undefined, undefined)).toEqual({});
    expect(mergeKindTallies()).toEqual({});
    for (const out of [mergeKindTallies(a), mergeKindTallies(undefined, a), mergeKindTallies(a, {})]) {
      expect(out).toEqual(a);
      out["author-identity"]!.byModel["codex:gpt-6.1-terra"] = 99;
      out.curate!.calls = 99;
    }
    expect(a["author-identity"]!.byModel["codex:gpt-6.1-terra"]).toBe(1);
    expect(a.curate!.calls).toBe(1);
  });

  it("kindCallsTotal은 종류마다 calls를 더한다 · 없으면 0", () => {
    expect(kindCallsTotal(merged)).toBe(5);
    expect(kindCallsTotal({})).toBe(0);
    expect(kindCallsTotal(undefined)).toBe(0);
    expect(kindCallsTotal()).toBe(0);
  });
});

describe("readKindTallies — DB jsonb를 방어적으로 읽는다(옛 행에는 칸이 없고, 모양이 틀린 값이 와도 기록이 죽지 않는다)", () => {
  it("올바른 칸은 그대로 · 칸이 없거나 객체가 아니면 빈 칸", () => {
    const ok: KindTallies = { note: tally({ calls: 2, byModel: { "claude:sonnet": 2 }, units: 1, unreadable: 1 }) };
    expect(readKindTallies(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
    for (const bad of [undefined, null, "kinds", 7, true, [], [tally()]]) expect(readKindTallies(bad), String(bad)).toEqual({});
  });

  it("모르는 종류 id는 버리고 · 숫자가 아닌 칸은 0 · byModel은 숫자 칸만 · 객체가 아닌 종류 칸은 건너뛴다", () => {
    expect(readKindTallies({
      "no-such-kind": tally({ calls: 5, units: 5 }),
      curate: { calls: "3", byModel: { "claude:sonnet": 2, "codex:x": "1", "bad": null }, escalated: Number.NaN, fallbacks: 1, units: 1, unreadable: "2" },
      note: "x", suggest: null, "first-page": [],
    })).toEqual({
      curate: { calls: 0, byModel: { "claude:sonnet": 2 }, escalated: 0, fallbacks: 1, units: 1, unitsFailed: 0, unreadable: 0 },
    });
    expect(readKindTallies({ curate: { byModel: "x" } })).toEqual({ curate: tally() });
  });

  it("못 읽은 답 칸(unreadable)이 없던 칸도 읽힌다 — 0으로(칸이 늘기 전에 쓴 행)", () => {
    expect(readKindTallies({ curate: { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0 } }))
      .toEqual({ curate: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }) });
  });

  it("읽은 결과는 종류 선언 순서로 선다 — 저장된 키 순서와 무관", () => {
    const out = readKindTallies({ curate: tally({ units: 1 }), note: tally({ units: 1 }), "author-identity": tally({ units: 1 }) });
    expect(Object.keys(out)).toEqual(CALL_KIND_IDS.filter((k) => ["note", "author-identity", "curate"].includes(k)));
  });
});

describe("trackLlm.kinds — 호출마다 그 종류의 칸을 센다", () => {
  const codex = (model: string | null, over: Partial<LlmReply> = {}) => reply("ok", { provider: "codex", model, ...over });

  it("처음 호출 + 큰 모델로 다시 — calls 2 · 답한 모델별 · escalated 1 · units 1(설계 §6 예) · 센 값은 counters와 같은 호출이다", async () => {
    const s = scriptedLlm(codex("gpt-6.1-terra"), codex("gpt-6.2-astra"));
    const t = trackLlm({ callLlm: s.fn, callPolicies: escalating("author-identity") });
    await t.call("author-identity", "p");
    await t.callStrong("author-identity", "p");
    expect(t.kinds("ok")).toEqual({
      "author-identity": { calls: 2, byModel: { "codex:gpt-6.1-terra": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0 },
    });
    expect(t.counters()).toEqual({ llmClaude: 0, llmCodex: 2, llmFallbacks: 0, llmEscalated: 1 });
  });

  it("폴백이 답한 호출은 fallbacks로 세고, 모델은 답한 쪽(폴백)의 것이다 — 모델을 안 정한 CLI는 센티널 이름", async () => {
    const s = scriptedLlm(reply("a", { provider: "codex", model: "gpt-6.2-sol", fellBack: true }), reply("b", { provider: "claude", model: null, fellBack: true }), reply("c"));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    for (let i = 0; i < 3; i++) await t.call("venue-place", "p");
    expect(t.kinds("ok")["venue-place"]).toEqual({
      calls: 3, byModel: { "codex:gpt-6.2-sol": 1, "claude:cli-default": 1, "claude:sonnet": 1 }, escalated: 0, fallbacks: 2, units: 1, unitsFailed: 0, unreadable: 0,
    });
    expect(t.counters()).toMatchObject({ llmClaude: 2, llmCodex: 1, llmFallbacks: 2 });
  });

  it("text()도 센다 · 한 단위가 여러 종류를 부르면 종류마다 따로 센다(정리 노트가 이어 붙인 연결 제안) — 종류마다 단위 1", async () => {
    const s = scriptedLlm(reply("note text"), reply("suggest text", { model: "opus" }), reply("again", { model: "opus" }));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    expect(await t.text("note", "p")).toBe("note text");
    await t.call("suggest", "p");
    await t.call("suggest", "p");
    expect(t.kinds("ok")).toEqual({
      note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }),
      suggest: tally({ calls: 2, byModel: { "claude:opus": 2 }, units: 1 }),
    });
  });

  it("종류를 하나도 안 물은 단위는 빈 칸 — 지어내지 않는다", () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("x")).fn, callPolicies: callPolicies() });
    expect(t.kinds("ok")).toEqual({});
    expect(t.kinds("failed")).toEqual({});
    expect(t.kinds("blocked")).toEqual({});
  });

  it("종류별 calls의 합 = llmClaude + llmCodex, byModel 값의 합 = calls — 폴백 · 큰 모델로 다시 · 답 없이 던진 호출 · 섞인 공급자가 한 단위에 있어도", async () => {
    const s = scriptedLlm(
      reply("1"),                                                                    // note · claude:sonnet
      codex("gpt-6.2-sol"),                                                          // suggest · codex
      () => { throw new Error("CLI 고장"); },                                        // curate · 답 없이 던짐(어느 집계에도 안 든다)
      codex(null, { fellBack: true }),                                               // curate · 폴백이 답(codex 센티널 모델)
      reply("5", { model: null }),                                                   // recommend-approach · 큰 모델로 다시(claude 센티널)
      () => { throw new LimitError("codex", null, "limit"); },                       // note · 한도 — 답 없음
    );
    const t = trackLlm({ callLlm: s.fn, callPolicies: escalating("recommend-approach") });
    await t.call("note", "p");
    await t.call("suggest", "p");
    await expect(t.call("curate", "p")).rejects.toThrow("CLI 고장");
    await t.call("curate", "p");
    await t.callStrong("recommend-approach", "p");
    await expect(t.call("note", "p")).rejects.toBeInstanceOf(LimitError);

    const kinds = t.kinds("blocked");
    expect(kindCallsTotal(kinds)).toBe(4);
    expect(kindCallsTotal(kinds)).toBe(llmCallsOf(t.counters()));
    for (const [kind, k] of Object.entries(kinds)) expect(Object.values(k.byModel).reduce((n, v) => n + v, 0), kind).toBe(k.calls);
    expect(kinds.note).toEqual(tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }));
    expect(kinds.suggest).toEqual(tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 }, units: 1 }));
    expect(kinds.curate).toEqual(tally({ calls: 1, byModel: { "codex:gpt-6.2-astra": 1 }, fallbacks: 1, units: 1 }));
    expect(kinds["recommend-approach"]).toEqual(tally({ calls: 1, byModel: { "claude:cli-default": 1 }, escalated: 1, units: 1 }));
    expect(t.counters()).toEqual({ llmClaude: 2, llmCodex: 2, llmFallbacks: 1, llmEscalated: 1 });
  });

  it("한도로 멈춘 단위는 실패로 세지 않는다 — 답이 온 호출은 센다 · 막힌 호출은 안 센다 · units 1", async () => {
    const s = scriptedLlm(reply("x"), () => { throw new LimitError("claude", null, "limit"); });
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    await t.call("author-identity", "p");
    await t.call("author-identity", "p").catch(() => {});
    expect(t.kinds("blocked")["author-identity"]).toEqual({ calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0 });
  });

  // 선택(설계 §6 "units = 그 종류 단위 수"): 단위는 그 종류를 **물은** 단위다. 이미 정지 중이라 호출기가 부르지 않은 막힘(ProviderPausedError)만 낸 단위도 그 종류의 단위 1이다 —
  // 잡의 unit_count와 unitsBlocked가 그 단위를 세므로(blocked 단위도 단위다) 종류별 수가 같은 단위를 놓치지 않는다. 답이 없었으니 calls·byModel은 비고, 실패가 아니다.
  it("이미 정지 중이라 안 부른 막힘만 낸 단위 — 그 종류의 단위 1 · calls 0 · byModel 빈 칸 · 실패 아님", async () => {
    const paused = new ProviderPausedError("codex", new Date("2026-12-06T05:00:00Z"), "저자 신원 확인·프로필 — 쓸 공급자가 정지 중이다(codex ~… · 폴백 없음)");
    const t = trackLlm({ callLlm: scriptedLlm(() => { throw paused; }).fn, callPolicies: callPolicies() });
    await expect(t.call("author-identity", "p")).rejects.toBe(paused);
    expect(t.kinds("blocked")).toEqual({ "author-identity": tally({ units: 1 }) });
    expect(kindCallsTotal(t.kinds("blocked"))).toBe(llmCallsOf(t.counters()));
    expect(t.counters()).toEqual({ llmClaude: 0, llmCodex: 0, llmFallbacks: 0 });
  });

  // 실패한 단위의 실패는 그 단위가 **실패했을 때 돌던 종류**(마지막으로 물은 종류)에만 센다 — 정리 노트 단위가 노트를 저장하고 이어 붙인 연결 제안에서 실패하면
  // 노트는 단위 1 · 실패 0, 연결 제안이 단위 1 · 실패 1이다(노트 종류의 실패율이 연결 제안 실패로 부풀지 않는다 — 단위 억제 책도 같은 말을 한다: note.ts noteDone).
  it("실패한 단위 — 실패했을 때 돌던 종류(마지막으로 물은 종류)에만 unitsFailed 1 · 앞서 끝난 종류는 단위 1 · 실패 0 · 호출이 답 없이 죽었으면 calls 0인 채로 센다", async () => {
    const s = scriptedLlm(reply("a"), () => { throw new Error("CLI 고장"); });
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("suggest", "p").catch(() => {});
    expect(t.kinds("failed")).toEqual({
      note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1, unitsFailed: 0 }),
      suggest: tally({ units: 1, unitsFailed: 1 }),
    });
    expect(kindCallsTotal(t.kinds("failed"))).toBe(llmCallsOf(t.counters()));
  });

  it("실패한 단위 — 앞 종류의 단계에서 실패했으면 그 종류만(뒤 종류는 아직 안 물었다) · 한 종류를 다시 물어도(큰 모델로 다시) 마지막 종류는 그 종류", async () => {
    const early = trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() });
    await early.call("note", "p");
    expect(early.kinds("failed")).toEqual({ note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1, unitsFailed: 1 }) });

    const retried = trackLlm({ callLlm: scriptedLlm(reply("a"), reply("b"), reply("c")).fn, callPolicies: escalating("note", "suggest") });
    await retried.call("note", "p");
    await retried.call("suggest", "p");
    await retried.callStrong("suggest", "p"); // 마지막으로 물은 것은 큰 모델로 다시 물은 연결 제안
    const kinds = retried.kinds("failed");
    expect(kinds.note?.unitsFailed).toBe(0);
    expect(kinds.suggest).toMatchObject({ calls: 2, escalated: 1, units: 1, unitsFailed: 1 });

    // 순서가 뒤섞여도 "마지막으로 물은" 종류다(같은 종류를 앞뒤로 물으면 그 종류)
    const back = trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() });
    await back.call("suggest", "p");
    await back.call("note", "p");
    await back.call("suggest", "p");
    expect(Object.fromEntries(Object.entries(back.kinds("failed")).map(([k, v]) => [k, v.unitsFailed]))).toEqual({ note: 0, suggest: 1 });
  });

  it("실패한 단위인데 아무 종류도 안 물었으면 셀 곳이 없다 · 실패 아닌 단위(ok · blocked)는 어느 종류도 실패로 안 센다", async () => {
    expect(trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() }).kinds("failed")).toEqual({});
    const t = trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("suggest", "p");
    for (const outcome of ["ok", "blocked"] as const) {
      for (const k of Object.values(t.kinds(outcome))) expect(k.unitsFailed, outcome).toBe(0);
    }
  });

  it("kinds()는 부를 때마다 새 사본이다 — 고쳐도 추적기가 안 변하고, 이어서 더 불러도 앞 사본은 안 변한다", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("x")).fn, callPolicies: callPolicies() });
    await t.call("curate", "p");
    const first = t.kinds("ok");
    first.curate!.byModel["claude:sonnet"] = 99;
    first.curate!.calls = 99;
    await t.call("curate", "p");
    expect(first.curate!.calls).toBe(99);
    expect(t.kinds("ok").curate).toEqual(tally({ calls: 2, byModel: { "claude:sonnet": 2 }, units: 1 }));
  });
});

// 못 읽은 답(unreadable) — 러너가 파서 자리에서 "끝내 못 읽었다"고 알리면 그 종류의 칸에 센다(markUnreadable). 단위의 결과(unitsFailed)와는 따로다:
// 검증 · 절 보강은 못 읽은 답이 단위를 실패로 만들지 않고(판정 없음 — 단위 상태 ok), 정리 노트 · 연결 제안은 실패로도 만든다(둘 다 오른다).
describe("trackLlm.markUnreadable — 끝내 못 읽은 답은 단위의 결과와 따로 센다", () => {
  it("그 종류의 unreadable을 올린다 — 호출 수 · 단위 결과는 그대로(ok 단위도 못 읽은 답을 센다)", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("??"), reply("??", { model: "opus" })).fn, callPolicies: escalating("author-identity") });
    await t.call("author-identity", "p");
    await t.callStrong("author-identity", "p");
    t.markUnreadable("author-identity"); // 큰 모델로 다시 물은 뒤에도 못 읽었다 — 질문 하나의 최종 답이 못 읽힘
    expect(t.kinds("ok")).toEqual({
      "author-identity": tally({ calls: 2, byModel: { "claude:sonnet": 1, "claude:opus": 1 }, escalated: 1, units: 1, unreadable: 1 }),
    });
    expect(t.counters()).toMatchObject({ llmClaude: 2, llmEscalated: 1 }); // 호출 집계는 못 읽은 답과 무관하다
  });

  it("실패한 단위에서는 둘 다 오른다(unitsFailed는 마지막 종류에만 · unreadable은 못 읽은 종류에)", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("note"), reply("???")).fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("suggest", "p");
    t.markUnreadable("suggest");
    expect(t.kinds("failed")).toEqual({
      note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }),
      suggest: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1, unitsFailed: 1, unreadable: 1 }),
    });
  });

  it("개수를 줘서 올릴 수 있다(회차가 여러 묶음 · 논문을 물었을 때) · 0 이하는 아무것도 안 한다 — 안 물은 종류의 칸을 만들지 않는다", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() });
    t.markUnreadable("curate", 0);
    t.markUnreadable("curate", -1);
    expect(t.kinds("ok")).toEqual({}); // 묻지 않았으니 칸이 없다
    await t.call("curate", "p");
    t.markUnreadable("curate", 2);
    t.markUnreadable("curate");
    expect(t.kinds("ok").curate).toEqual(tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1, unreadable: 3 }));
  });

  it("못 읽은 답은 마지막으로 물은 종류를 바꾸지 않는다 — 앞 종류에 알려도 실패는 마지막으로 물은 종류에", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("a")).fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("suggest", "p");
    t.markUnreadable("note");
    const kinds = t.kinds("failed");
    expect(kinds.note).toMatchObject({ unreadable: 1, unitsFailed: 0 });
    expect(kinds.suggest).toMatchObject({ unreadable: 0, unitsFailed: 1 });
  });
});

describe("kindOutcomeOf — 단위·회차 결과의 상태 → 종류 기록의 결과", () => {
  it("failed만 실패 · blocked(한도·이미 정지 중이라 안 부른 막힘·임베딩 서버 막힘)는 실패가 아니다 · 착지한 partial도 실패가 아니다", () => {
    expect(kindOutcomeOf("failed")).toBe("failed");
    expect(kindOutcomeOf("blocked")).toBe("blocked");
    for (const s of ["ok", "partial"] as const) expect(kindOutcomeOf(s), s).toBe("ok");
  });
});
