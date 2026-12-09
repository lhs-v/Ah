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
 *   ⑦ tokens · toolUses = **답이 온 호출**이 낸 사용량의 합(설계 §8 — 값은 계산하지 않는다) · untracked = 답은 왔지만 사용량을 못 낸 호출 수 — 0을 지어내 더하지 않는다(tokens는 calls − untracked번의 합)
 *   ⑧ answeredIds = CLI가 알려 준 실제로 답한 모델 id별 호출 수(id를 안 준 호출은 안 센다) — 합치기 · 읽기 · 사본 규칙은 다른 칸과 같다(옛 행에는 칸이 없다)
 */
import { describe, it, expect } from "vitest";
import type { CallUsage } from "@/jobs/call-usage";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { countCallUsage, emptyKindTally, kindCallsTotal, mergeKindTallies, readKindTallies, type KindTallies, type KindTally } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { kindOutcomeOf, trackLlm } from "@/jobs/runners/common";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import type { LlmReply } from "@/jobs/runners/types";
import { callPolicies, escalating, noUsage, reply, scriptedLlm } from "./runners/ctx-fixture";

const tally = (over: Partial<KindTally> = {}): KindTally =>
  ({ calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 0, unitsFailed: 0, unreadable: 0, ...noUsage(), ...over });
/** 사용량이 실린 한 호출의 사용량 — 칸마다 다른 수라 어느 칸이 어느 칸에 더해졌는지 바뀌면 드러난다. */
const use = (over: Partial<CallUsage> = {}): CallUsage => ({ input: 1000, cached: 700, cacheWrite: 30, output: 50, reasoning: 20, webSearch: 2, ...over });
/** 답이 over인 호출 하나만 하는 추적기 재료 — 기본 정책(큰 모델로 다시 없음). */
const ctxReplying = (over: Partial<LlmReply>) => ({ callLlm: scriptedLlm(reply("x", over)).fn, callPolicies: callPolicies() });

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
    "author-identity": tally({ calls: 3, byModel: { "codex:gpt-6.1-terra": 2, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 1, units: 2, unitsFailed: 1, unreadable: 3 }),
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

  describe("사용량 칸(tokens · toolUses · untracked · answeredIds)", () => {
    const x: KindTallies = {
      curate: tally({ calls: 2, units: 1, tokens: { input: 100, cached: 40, cacheWrite: 5, output: 10, reasoning: 2 }, toolUses: { webSearch: 1 }, untracked: 1, answeredIds: { "claude-sonnet-5-5": 1 } }),
      note: tally({ calls: 1, units: 1, tokens: { input: 9, cached: 0, cacheWrite: 0, output: 1, reasoning: 0 }, answeredIds: { "claude-opus-5-5": 1 } }),
    };
    const y: KindTallies = {
      curate: tally({ calls: 1, units: 1, tokens: { input: 7, cached: 3, cacheWrite: 1, output: 4, reasoning: 1 }, toolUses: { webSearch: 4 }, answeredIds: { "claude-sonnet-5-5": 1, "claude-haiku-5-5": 2 } }),
    };

    it("칸마다 더한다 — 토큰 다섯 칸 · 웹 검색 · 못 센 호출 · 답한 모델 id는 id별로", () => {
      expect(mergeKindTallies(x, y).curate).toEqual(tally({
        calls: 3, units: 2, tokens: { input: 107, cached: 43, cacheWrite: 6, output: 14, reasoning: 3 }, toolUses: { webSearch: 5 }, untracked: 1,
        answeredIds: { "claude-sonnet-5-5": 2, "claude-haiku-5-5": 2 },
      }));
      expect(mergeKindTallies(y, x)).toEqual(mergeKindTallies(x, y)); // 순서와 무관(60분 묶음에 단위가 어떤 순서로 쌓여도 같다)
    });

    it("한쪽에만 있는 종류의 사용량 칸도 사본이다 — 합친 결과를 고쳐도 원본은 그대로", () => {
      const before = structuredClone({ x, y });
      const out = mergeKindTallies(x, y);
      expect(out.note).toEqual(x.note);
      out.note!.tokens.input = 99; out.note!.toolUses.webSearch = 99; out.note!.answeredIds["claude-opus-5-5"] = 99; out.note!.untracked = 99;
      out.curate!.tokens.output = 99; out.curate!.answeredIds["claude-sonnet-5-5"] = 99;
      expect({ x, y }).toEqual(before);
    });

    it("emptyKindTally는 모든 칸이 0 · 빈 맵이다 — 부를 때마다 새 객체", () => {
      expect(emptyKindTally()).toEqual(tally());
      const a = emptyKindTally();
      a.tokens.input = 5; a.byModel.x = 1; a.answeredIds.y = 1;
      expect(emptyKindTally()).toEqual(tally());
    });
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
      curate: tally({ byModel: { "claude:sonnet": 2 }, fallbacks: 1, units: 1 }),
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

  // 사용량 칸(설계 §8)은 이 기록 뒤에 생겼다 — 그 전에 쓴 행에는 칸이 없다. 없는 수는 0으로 읽을 뿐 어떤 호출도 "못 셌다(untracked)"고 지어내지 않는다.
  describe("사용량 칸", () => {
    const stored = {
      calls: 2, byModel: { "claude:sonnet": 2 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0,
      tokens: { input: 5, cached: 2, cacheWrite: 1, output: 3, reasoning: 1 }, toolUses: { webSearch: 2 }, untracked: 1, answeredIds: { "claude-sonnet-5-5": 1 },
    };

    it("저장된 칸은 그대로 읽는다 · 사본이다", () => {
      const out = readKindTallies({ curate: stored });
      expect(out).toEqual({ curate: stored });
      out.curate!.tokens.input = 99; out.curate!.answeredIds["claude-sonnet-5-5"] = 99;
      expect(stored.tokens.input).toBe(5);
      expect(stored.answeredIds["claude-sonnet-5-5"]).toBe(1);
    });

    it("칸이 없던 행(사용량 칸이 생기기 전)은 0 · 빈 맵으로 읽힌다 — untracked도 0이다", () => {
      const old = Object.fromEntries(Object.entries(stored).filter(([k]) => !["tokens", "toolUses", "untracked", "answeredIds"].includes(k)));
      expect(readKindTallies({ curate: old })).toEqual({ curate: tally({ calls: 2, byModel: { "claude:sonnet": 2 }, units: 1 }) });
    });

    it("모양이 틀린 칸은 0 — 객체가 아닌 tokens · toolUses, 숫자가 아닌 칸 · 숫자가 아닌 모델 id 칸은 버린다", () => {
      const bad = readKindTallies({ curate: { ...stored, tokens: "x", toolUses: [], untracked: "1", answeredIds: { a: "1", b: 2, c: null, d: Number.NaN } } });
      expect(bad).toEqual({ curate: tally({ calls: 2, byModel: { "claude:sonnet": 2 }, units: 1, answeredIds: { b: 2 } }) });
      expect(readKindTallies({ curate: { ...stored, tokens: { input: "5", cached: Number.NaN, output: 3 } } }).curate?.tokens)
        .toEqual({ input: 0, cached: 0, cacheWrite: 0, output: 3, reasoning: 0 });
      expect(readKindTallies({ curate: { ...stored, answeredIds: "x" } }).curate?.answeredIds).toEqual({});
    });
  });
});

// 호출 종류 설계 §13.6 — agy는 웹 검색 수를 내지 않는다. 그 호출은 검색 0이 아니라 "검색 수 모름"으로 센다(0을 지어내지 않는다). 칸은 0이면 없다(그 전 기록의 모양 그대로).
describe("웹 검색 수를 모르는 호출(agy) — toolUses.webSearchUnknown", () => {
  const agyUse: CallUsage = { input: 100, cached: 0, cacheWrite: 0, output: 10, reasoning: 5, webSearch: null };
  const codexUse: CallUsage = { input: 50, cached: 0, cacheWrite: 0, output: 5, reasoning: 0, webSearch: 2 };
  it("토큰은 더하고 검색 수는 모름으로 센다 — 아는 호출의 검색 수와 섞지 않는다", () => {
    const t = emptyKindTally();
    countCallUsage(t, agyUse, null);
    countCallUsage(t, codexUse, null);
    expect(t.tokens).toEqual({ input: 150, cached: 0, cacheWrite: 0, output: 15, reasoning: 5 });
    expect(t.toolUses).toEqual({ webSearch: 2, webSearchUnknown: 1 });
    expect(t.untracked).toBe(0);
  });
  it("합치기 · DB에서 읽기 — 있으면 더하고 · 0이면 칸이 없다", () => {
    const a: KindTallies = { "venue-place": { ...emptyKindTally(), calls: 3, toolUses: { webSearch: 0, webSearchUnknown: 3 } } };
    const b: KindTallies = { "venue-place": { ...emptyKindTally(), calls: 1, toolUses: { webSearch: 4 } } };
    expect(mergeKindTallies(a, b)["venue-place"]?.toolUses).toEqual({ webSearch: 4, webSearchUnknown: 3 });
    expect(mergeKindTallies(b, b)["venue-place"]?.toolUses).toEqual({ webSearch: 8 });
    expect(readKindTallies(JSON.parse(JSON.stringify(a)))["venue-place"]?.toolUses).toEqual({ webSearch: 0, webSearchUnknown: 3 });
    expect(readKindTallies({ "venue-place": { calls: 1, toolUses: { webSearch: 1, webSearchUnknown: 0 } } })["venue-place"]?.toolUses).toEqual({ webSearch: 1 });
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
      "author-identity": tally({ calls: 2, byModel: { "codex:gpt-6.1-terra": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, units: 1 }),
    });
    expect(t.counters()).toEqual({ llmClaude: 0, llmCodex: 2, llmFallbacks: 0, llmEscalated: 1 });
  });

  it("폴백이 답한 호출은 fallbacks로 세고, 모델은 답한 쪽(폴백)의 것이다 — 모델을 안 정한 CLI는 센티널 이름", async () => {
    const s = scriptedLlm(reply("a", { provider: "codex", model: "gpt-6.2-sol", fellBack: true }), reply("b", { provider: "claude", model: null, fellBack: true }), reply("c"));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    for (let i = 0; i < 3; i++) await t.call("venue-place", "p");
    expect(t.kinds("ok")["venue-place"]).toEqual(tally({
      calls: 3, byModel: { "codex:gpt-6.2-sol": 1, "claude:cli-default": 1, "claude:sonnet": 1 }, fallbacks: 2, units: 1,
    }));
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
    expect(t.kinds("blocked")["author-identity"]).toEqual(tally({ calls: 1, byModel: { "claude:sonnet": 1 }, units: 1 }));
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

// 사용량(설계 §8) — 답이 온 호출이 실어 온 토큰 · 웹 검색 수를 같은 자리에서 그 종류의 칸에 더한다. 값(달러)은 계산하지 않는다 — 수만 센다.
// 사용량을 못 낸 호출(옛 CLI · 사건 줄이 깨짐)은 untracked로 세고 토큰은 더하지 않는다: 0을 지어내 더하면 "그 호출은 토큰을 안 썼다"가 된다.
describe("trackLlm.kinds — 사용량(tokens · toolUses · untracked · answeredIds)", () => {
  it("사용량이 없는 호출은 untracked로 센다", async () => {
    const t = trackLlm(ctxReplying({ usage: null, answeredId: null }));
    await t.call("note", "p");
    expect(t.kinds("ok").note).toMatchObject({ calls: 1, untracked: 1, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 } });
  });

  it("호출마다 그 종류의 칸에 더한다 — 토큰 다섯 칸 · 웹 검색 수 · 처음 호출 · 큰 모델로 다시 · 폴백이 답한 호출 모두", async () => {
    const s = scriptedLlm(
      reply("a", { usage: use() }),
      reply("b", { usage: use({ input: 200, cached: 0, cacheWrite: 0, output: 5, reasoning: 0, webSearch: 0 }), provider: "codex", model: "gpt-6.2-astra" }),
      reply("c", { usage: use({ input: 10, cached: 1, cacheWrite: 2, output: 3, reasoning: 4, webSearch: 5 }), provider: "codex", model: "gpt-6.2-sol", fellBack: true }),
    );
    const t = trackLlm({ callLlm: s.fn, callPolicies: escalating("author-identity") });
    await t.call("author-identity", "p");
    await t.callStrong("author-identity", "p");
    await t.call("author-identity", "p");
    expect(t.kinds("ok")["author-identity"]).toEqual(tally({
      calls: 3, byModel: { "claude:sonnet": 1, "codex:gpt-6.2-astra": 1, "codex:gpt-6.2-sol": 1 }, escalated: 1, fallbacks: 1, units: 1,
      tokens: { input: 1210, cached: 701, cacheWrite: 32, output: 58, reasoning: 24 }, toolUses: { webSearch: 7 },
    }));
  });

  it("tokens는 calls − untracked번의 합이다 — 사용량을 못 낸 호출이 섞여도 그 호출만 untracked로 서고 나머지는 그대로 더한다", async () => {
    const s = scriptedLlm(reply("a", { usage: use() }), reply("b", { usage: null }), reply("c", { usage: use() }), reply("d", { usage: null }));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    for (let i = 0; i < 4; i++) await t.call("curate", "p");
    expect(t.kinds("ok").curate).toEqual(tally({
      calls: 4, byModel: { "claude:sonnet": 4 }, units: 1, untracked: 2, tokens: { input: 2000, cached: 1400, cacheWrite: 60, output: 100, reasoning: 40 }, toolUses: { webSearch: 4 },
    }));
  });

  it("종류마다 따로 센다 — 한 단위가 여러 종류를 부르면(정리 노트가 이어 붙인 연결 제안) 사용량도 그 종류의 것이다", async () => {
    const s = scriptedLlm(reply("n", { usage: use({ input: 500, webSearch: 0 }) }), reply("s", { usage: use({ input: 80, webSearch: 3 }) }));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("suggest", "p");
    const k = t.kinds("ok");
    expect(k.note?.tokens.input).toBe(500);
    expect(k.note?.toolUses.webSearch).toBe(0);
    expect(k.suggest?.tokens.input).toBe(80);
    expect(k.suggest?.toolUses.webSearch).toBe(3);
  });

  it("답 없이 던진 호출은 아무것도 더하지 않는다 — 한도 · 이미 정지 중이라 안 부른 막힘 · 실행 오류(untracked도 아니다)", async () => {
    const paused = new ProviderPausedError("codex", new Date("2026-12-06T05:00:00Z"), "정지 중");
    const s = scriptedLlm(
      reply("ok", { usage: use(), answeredId: "claude-sonnet-5-5" }),
      () => { throw new LimitError("claude", null, "limit"); },
      () => { throw paused; },
      () => { throw new Error("CLI 고장"); },
    );
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    await t.call("suggest", "p");
    for (let i = 0; i < 3; i++) await t.call("suggest", "p").catch(() => {});
    expect(t.kinds("blocked").suggest).toEqual(tally({
      calls: 1, byModel: { "claude:sonnet": 1 }, units: 1, tokens: { input: 1000, cached: 700, cacheWrite: 30, output: 50, reasoning: 20 }, toolUses: { webSearch: 2 }, answeredIds: { "claude-sonnet-5-5": 1 },
    }));
  });

  it("답한 모델 id는 id를 준 호출만 id별로 센다 — 사용량 유무와 따로다 · 합 ≤ calls", async () => {
    const s = scriptedLlm(
      reply("a", { usage: use(), answeredId: "claude-sonnet-5-5" }),
      reply("b", { usage: null, answeredId: "claude-sonnet-5-5" }),
      reply("c", { usage: use(), answeredId: "claude-opus-5-5" }),
      reply("d", { usage: use(), provider: "codex", model: "gpt-6.2-sol", answeredId: null }),
    );
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    for (let i = 0; i < 4; i++) await t.call("recommend-approach", "p");
    const k = t.kinds("ok")["recommend-approach"]!;
    expect(k.answeredIds).toEqual({ "claude-sonnet-5-5": 2, "claude-opus-5-5": 1 });
    expect(Object.values(k.answeredIds).reduce((n, v) => n + v, 0)).toBeLessThanOrEqual(k.calls);
    expect(k.untracked).toBe(1);
  });

  it("호출 수 불변식은 사용량이 실려도 그대로다 — 종류별 calls의 합 = llmClaude + llmCodex · byModel 값의 합 = calls", async () => {
    const s = scriptedLlm(reply("1", { usage: use() }), reply("2", { usage: null, provider: "codex", model: null, fellBack: true }), reply("3", { usage: use(), model: "opus" }));
    const t = trackLlm({ callLlm: s.fn, callPolicies: callPolicies() });
    await t.call("note", "p");
    await t.call("curate", "p");
    await t.call("curate", "p");
    const kinds = t.kinds("ok");
    expect(kindCallsTotal(kinds)).toBe(llmCallsOf(t.counters()));
    for (const [kind, k] of Object.entries(kinds)) expect(Object.values(k.byModel).reduce((n, v) => n + v, 0), kind).toBe(k.calls);
  });

  it("kinds()는 사용량 칸도 새 사본이다 — 고쳐도 추적기가 안 변하고, 이어서 더 불러도 앞 사본은 안 변한다", async () => {
    const t = trackLlm({ callLlm: scriptedLlm(reply("x", { usage: use(), answeredId: "claude-sonnet-5-5" })).fn, callPolicies: callPolicies() });
    await t.call("curate", "p");
    const first = t.kinds("ok");
    first.curate!.tokens.input = 99; first.curate!.toolUses.webSearch = 99; first.curate!.answeredIds["claude-sonnet-5-5"] = 99; first.curate!.untracked = 99;
    await t.call("curate", "p");
    expect(first.curate!.tokens.input).toBe(99);
    expect(t.kinds("ok").curate).toEqual(tally({
      calls: 2, byModel: { "claude:sonnet": 2 }, units: 1, tokens: { input: 2000, cached: 1400, cacheWrite: 60, output: 100, reasoning: 40 }, toolUses: { webSearch: 4 }, answeredIds: { "claude-sonnet-5-5": 2 },
    }));
  });

  it("호출이 준 사용량 객체를 추적기가 쥐고 있지 않는다 — 호출 뒤에 그 객체를 고쳐도 센 값은 그대로", async () => {
    const u = use();
    const t = trackLlm({ callLlm: scriptedLlm(reply("x", { usage: u })).fn, callPolicies: callPolicies() });
    await t.call("curate", "p");
    u.input = 1; u.webSearch = 1;
    expect(t.kinds("ok").curate).toMatchObject({ tokens: { input: 1000 }, toolUses: { webSearch: 2 } });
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
