/**
 * verify.<kind> 잡 러너 — 검증기마다 잡 하나(설계 §2 예산 기아 해소: 벤치마크가 verify 예산을 다 써
 * 저자 113명이 0/113이던 자리). 검증기 의미는 각자 테스트가 지키므로 여기는 스텁 팩토리(db 무접촉)로
 * 러너 계약만 본다: kind 선택·auto 버킷 선처리(호출 0)·verify 1종(호출 1)·한도 blocked(구 runVerify가
 * 삼키던 LimitError)·파싱 실패/예외의 억제·noteAttempt·선별 격리.
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../../helpers/db";
import type { Verifier, VerifierDeps, VerifierFactory, VerifierSelection } from "@/verify/verifier";
import type { CallKindId } from "@/jobs/call-kind-ids";
import { kindCallsTotal, mergeKindTallies } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { UnitResult } from "@/jobs/runners/types";
import { escalating, mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

beforeEach(() => { clearUnitCooldowns(); });

const dummyDb = {};

type Stub = {
  name: string;
  sel: VerifierSelection<string>;
  parseNull?: boolean;
  failSelect?: boolean;
  /** auto 버킷 실행이 던진다(auto 일부 실패 → partial). */
  failAuto?: boolean;
  attempts?: string[];
  /** apply의 던지지 않는 failed 착지(전이 가드 0행 = 사람 우선) — noteAttempt를 **안** 부르는 경로. */
  applyFailed?: boolean;
  /** noteAttempt 훅이 던진다 — 러너가 삼키고 로그만 남기는가. */
  noteAttemptThrows?: boolean;
  /** 옵셔널 진행 로그 훅(저자 스펙 §4.8) — 없으면 "카드 N장". */
  targetNote?: (target: string) => string;
  /** 팩토리가 받은 deps 기록 — 러너가 닫은 기본값(s2AuthorExists)의 관측 창. */
  depsSeen?: VerifierDeps[];
  /** 이 답이면 못 읽음(null) — 첫 답만 못 읽게 할 때(어려우면 큰 모델로 다시 — 2026-11-26). */
  unparsedIf?: (raw: string) => boolean;
  /** 검증기의 다시 묻기 조건(escalate) — 애매한 답 표시. */
  escalateIf?: (raw: string) => boolean;
  /** apply가 받은 판정 기록. */
  applied?: string[];
  /** 대상마다 호출 종류(verifier.kindOf) — 없으면 그 검증기 잡의 첫 종류. */
  kindOf?: (target: string) => CallKindId;
};

/** 스텁 검증기 이름 → 기본 호출 종류(실 검증기 다섯의 첫 종류). */
const DEFAULT_KIND: Record<string, CallKindId> = {
  benchmark: "benchmark-verify", author: "author-identity", institution: "institution-promote", citation: "citation-verify", venue: "venue-place",
};

/** 실물 select 계약 동형: verify 버킷만 limit으로 자른다(auto는 무제한). noteAttempt는 기록만. */
function stub(spec: Stub): VerifierFactory {
  const { targetNote } = spec;
  return (deps) => {
    spec.depsSeen?.push(deps);
    return {
    name: spec.name,
    kindOf: (target) => spec.kindOf?.(String(target)) ?? DEFAULT_KIND[spec.name],
    async select(_db, limit) {
      if (spec.failSelect) throw new Error("선별 폭발");
      return { ...spec.sel, verify: spec.sel.verify.slice(0, Math.max(0, limit)) };
    },
    buildPrompt: async (_db, target) => `p-${String(target)}`,
    parse: (raw) => (spec.parseNull || spec.unparsedIf?.(raw) ? null : raw),
    ...(spec.escalateIf ? { escalate: (v: unknown) => spec.escalateIf!(String(v)) } : {}),
    apply: async (_db, target, verdict) => (spec.applied?.push(String(verdict)), spec.applyFailed
      ? { outcome: "failed" as const, slug: String(target), cards: 0, failReason: "사람 우선(되돌리기·재검증과 경쟁)" }
      : { outcome: "created" as const, slug: String(target), cards: 1 }),
    applyAutoApprove: async (_db, target) => {
      if (spec.failAuto) throw new Error("auto 폭발");
      return { outcome: "autoApproved" as const, slug: String(target), cards: 1 };
    },
    applyAutoReject: async (_db, target) => ({ outcome: "autoRejected" as const, slug: String(target), cards: 1 }),
    targetLabel: (target) => String(target),
    cardCount: () => 1,
    resultLogParts: () => [],
    noteAttempt: async (_db: Db, target: unknown, cause: "unparsed" | "failed") => {
      if (spec.noteAttemptThrows) throw new Error("verify_attempts UPDATE 실패");
      spec.attempts?.push(`${String(target)}:${cause}`);
    },
    ...(targetNote ? { targetNote: (target: unknown) => targetNote(String(target)) } : {}),
    } satisfies Verifier<unknown, unknown>;
  };
}

describe("verify.<kind> — 선택·단위", () => {
  it("kind별로 자기 검증기만 본다 — hasWork = 단위 수(auto 버킷은 몇 건이든 1 + verify 대상 수) · 목록에 없는 kind는 0", async () => {
    const factories = [
      stub({ name: "benchmark", sel: { autoApprove: ["b-auto", "b-auto2"], autoReject: ["b-list"], verify: ["b1", "b2"] } }),
      stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] } }),
    ];
    const ctx = mkCtx(dummyDb, "verify.benchmark");
    expect(await createVerifyRunners("benchmark", { factories }).hasWork(ctx)).toBe(3);
    expect(await createVerifyRunners("author", { factories }).hasWork(ctx)).toBe(1);
    expect(await createVerifyRunners("institution", { factories }).hasWork(ctx)).toBe(0);
  });

  it("runOne = auto 버킷 전부(호출 0) + verify 1종(호출 1) · PassVTally 칸 · 도구 선언 통과", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: ["b-list"], verify: ["b1", "b2"] } })];
    const llm = scriptedLlm(reply("ok"));
    const r = await createVerifyRunners("benchmark", { factories }).runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: llm.fn }));
    expect(llm.calls).toEqual([{ kind: "benchmark-verify", prompt: "p-b1", allowedTools: ["WebSearch"] }]);
    expect(r).toMatchObject({
      status: "ok", unitId: "benchmark/b1", provider: "claude", model: "sonnet",
      counters: { targetsV: 3, doneV: 3, vAutoApproved: 1, vListRejected: 1, vCreated: 1, failedV: 0, llmClaude: 1 },
    });
  });

  it("verify 대상이 없고 auto만 있으면 호출 0 · unitId는 <kind>/auto", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: [] } })];
    const r = await createVerifyRunners("benchmark", { factories }).runOne!(mkCtx(dummyDb, "verify.benchmark"));
    expect(r).toMatchObject({ status: "ok", unitId: "benchmark/auto", counters: { vAutoApproved: 1, targetsV: 1 } });
  });
});

describe("verify.<kind> — auto 버킷 일부 실패(수정 라운드 1 m3)", () => {
  it("auto만 있고 일부 실패 → partial(단위 실패 아님)", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: ["b-list"], verify: [] }, failAuto: true })];
    const r = await createVerifyRunners("benchmark", { factories }).runOne!(mkCtx(dummyDb, "verify.benchmark"));
    expect(r).toMatchObject({ status: "partial", unitId: "benchmark/auto", counters: { failedV: 1, vListRejected: 1 } });
  });

  it("auto 실패 + verify 1종 성공 → partial · verify 1종 실패면 failed 그대로", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: ["b1"] }, failAuto: true })];
    const ok = await createVerifyRunners("benchmark", { factories })
      .runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: scriptedLlm(reply("ok")).fn }));
    expect(ok).toMatchObject({ status: "partial", unitId: "benchmark/b1", counters: { failedV: 1, vCreated: 1, llmClaude: 1 } });
    clearUnitCooldowns();
    const bad = await createVerifyRunners("benchmark", { factories })
      .runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: scriptedLlm(() => { throw new Error("CLI 고장"); }).fn }));
    expect(bad).toMatchObject({ status: "failed", unitId: "benchmark/b1", counters: { failedV: 2 } });
  });
});

describe("verify.<kind> — 실 VERIFIER_FACTORIES(수정 라운드 1 m4)", () => {
  it("빈 DB에서 다섯 kind 모두 hasWork 0 · 실패 로그 없음(조립·선별이 kind 이름과 맞물린다)", async () => {
    const db = await createTestDb();
    for (const kind of ["benchmark", "author", "institution", "citation", "venue"] as const) {
      const ctx = mkCtx(db, `verify.${kind}`);
      expect(await createVerifyRunners(kind).hasWork(ctx), kind).toBe(0);
      expect(ctx.logs, kind).toEqual([]);
    }
  });
});

describe("verify.<kind> — 실패 갈래", () => {
  it("LimitError → blocked · noteAttempt·억제 없음(한도는 대상 탓이 아니다)", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, attempts })];
    const runners = createVerifyRunners("author", { factories });
    const llm = scriptedLlm(() => { throw new LimitError("claude", null, "rate limit"); });
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: llm.fn });
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "blocked", unitId: "author/a1", provider: "claude", resetAt: null });
    expect(attempts).toEqual([]);
    expect(await runners.hasWork(ctx)).toBe(1);
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError) → blocked · blocker paused · 공급자 칸 없음 · noteAttempt·억제 없음", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, attempts })];
    const runners = createVerifyRunners("author", { factories });
    const llm = scriptedLlm(() => { throw new ProviderPausedError("codex", null, "저자 신원 확인·프로필 — 쓸 공급자가 정지 중이다(codex ~… · 폴백 없음)"); });
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: llm.fn });
    const r = await runners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: "author/a1", blocker: "paused" });
    expect(r).not.toHaveProperty("provider");
    expect(r).not.toHaveProperty("resetAt");
    expect(attempts).toEqual([]);
    expect(await runners.hasWork(ctx)).toBe(1);
  });

  it("파싱 실패 → vUnparsed + noteAttempt('unparsed') + 억제 — 다음 단위는 뒤 대상 · hasWork에서 빠진다", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: ["b1", "b2"] }, parseNull: true, attempts })];
    const runners = createVerifyRunners("benchmark", { factories });
    const llm = scriptedLlm(reply("??"));
    const ctx = mkCtx(dummyDb, "verify.benchmark", { callLlm: llm.fn });
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "ok", unitId: "benchmark/b1", counters: { vUnparsed: 1 } });
    expect(attempts).toEqual(["b1:unparsed"]);
    expect(await runners.hasWork(ctx)).toBe(1);
    await runners.runOne!(ctx);
    expect(llm.calls.map((c) => c.prompt)).toEqual(["p-b1", "p-b2"]);
  });

  it("일반 예외 → failed + noteAttempt('failed') + 억제 · manual은 억제를 건너 다시 시도", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "institution", sel: { autoApprove: [], autoReject: [], verify: ["i1"] }, attempts })];
    const runners = createVerifyRunners("institution", { factories });
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const r = await runners.runOne!(mkCtx(dummyDb, "verify.institution", { callLlm: bad.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "institution/i1", counters: { failedV: 1 } });
    expect(r.error).toContain("CLI 고장");
    expect(attempts).toEqual(["i1:failed"]);
    expect(await runners.hasWork(mkCtx(dummyDb, "verify.institution"))).toBe(0);
    expect((await runners.runOne!(mkCtx(dummyDb, "verify.institution"))).unitId).toBe("");

    const good = scriptedLlm(reply("ok"));
    const again = await runners.runOne!(mkCtx(dummyDb, "verify.institution", { callLlm: good.fn, manual: true }));
    expect(again).toMatchObject({ status: "ok", unitId: "institution/i1", counters: { vCreated: 1 } });
  });

  it("던지지 않는 failed 착지(사람 우선) → failed + 억제 · noteAttempt는 부르지 않는다(재시도가 아니다)", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: ["b1"] }, applyFailed: true, attempts })];
    const runners = createVerifyRunners("benchmark", { factories });
    const r = await runners.runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: scriptedLlm(reply("ok")).fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "benchmark/b1", counters: { failedV: 1 }, error: "사람 우선(되돌리기·재검증과 경쟁)" });
    expect(attempts).toEqual([]);
    expect(await runners.hasWork(mkCtx(dummyDb, "verify.benchmark"))).toBe(0); // 억제 중
  });

  it("noteAttempt 훅이 던져도 단위는 산다 — 삼키고 '재시도 기록 실패 <ref>' 로그만(실패를 두 번 세지 않는다)", async () => {
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true, noteAttemptThrows: true })];
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("??")).fn });
    const r = await createVerifyRunners("author", { factories }).runOne!(ctx);
    expect(r).toMatchObject({ status: "ok", unitId: "author/a1", counters: { vUnparsed: 1, failedV: 0 } });
    expect(ctx.logs.some((l) => l.startsWith("재시도 기록 실패 author/a1:"))).toBe(true);
  });

  it("선별이 던지면 hasWork 0(검증기 격리) · runOne은 failed", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: [] }, failSelect: true })];
    const runners = createVerifyRunners("benchmark", { factories });
    const ctx = mkCtx(dummyDb, "verify.benchmark");
    expect(await runners.hasWork(ctx)).toBe(0);
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "failed", unitId: "benchmark/?" });
    expect(ctx.logs.some((l) => l.includes("선별 폭발"))).toBe(true);
  });
});

describe("verify.<kind> — 옵셔널 훅·의존 닫기(구 V 큐 루프 테스트에서 이사 — 최종 리뷰 M3)", () => {
  it("진행 로그: targetNote 훅이 있으면 그 설명, 없으면 '카드 N장'(벤치마크 바이트 불변)", async () => {
    const withNote = [stub({
      name: "author", sel: { autoApprove: [], autoReject: [], verify: ["ilya"] },
      targetNote: (t) => `initial · 서재 8편 · 겹침 8/8 (${t})`,
    })];
    const a = mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("ok")).fn });
    await createVerifyRunners("author", { factories: withNote }).runOne!(a);
    expect(a.logs).toContain("Pass V: author/ilya — initial · 서재 8편 · 겹침 8/8 (ilya)");
    const plain = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } })];
    const b = mkCtx(dummyDb, "verify.benchmark", { callLlm: scriptedLlm(reply("ok")).fn });
    await createVerifyRunners("benchmark", { factories: plain }).runOne!(b);
    expect(b.logs).toContain("Pass V: benchmark/b1 — 카드 1장");
  });

  it("VerifierDeps.s2AuthorExists: 주입값이 그대로 흐르고, 미주입이면 러너가 기본값(함수)을 닫는다 — hasWork·runOne이 같은 닫기", async () => {
    const seen: VerifierDeps[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: [] }, depsSeen: seen })];
    const injected = async () => true;
    await createVerifyRunners("author", { factories, s2AuthorExists: injected }).runOne!(mkCtx(dummyDb, "verify.author"));
    expect(seen[0].s2AuthorExists).toBe(injected);
    const runners = createVerifyRunners("author", { factories });
    await runners.runOne!(mkCtx(dummyDb, "verify.author"));
    expect(typeof seen[1].s2AuthorExists).toBe("function"); // 기본값(s2AuthorDetails 기반) — **호출하지 않는다**(실 네트워크 0)
    await runners.hasWork(mkCtx(dummyDb, "verify.author"));
    expect(typeof seen[2].s2AuthorExists).toBe("function"); // 대기 셈과 본 실행이 같은 deps를 닫는다
  });
});

// 어려우면 큰 모델로 다시(2026-11-26 — 사용자 "어려운 저자 검증이나 어려운 task가 있을 거고 … 줄일 수 있으면 줄이는 것이 좋지" → "추천대로 해주고").
describe("verify.<kind> — 어려우면 큰 모델로 다시", () => {
  it("애매한 답(검증기 escalate) + 다시 물을 칸 → 같은 프롬프트를 큰 모델로 한 번 더 · 그 답을 적용 · llmEscalated 1", async () => {
    const applied: string[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, escalateIf: (r) => r === "애매", applied })];
    const llm = scriptedLlm(reply("애매", { provider: "codex", model: "gpt-6.2-sol" }), reply("같은 사람", { provider: "codex", model: "gpt-6.2-astra" }));
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: llm.fn, callPolicies: escalating("author-identity") });
    const r = await createVerifyRunners("author", { factories }).runOne!(ctx);
    expect(llm.calls).toEqual([
      { kind: "author-identity", prompt: "p-a1", allowedTools: ["WebSearch"] },
      { kind: "author-identity", prompt: "p-a1", allowedTools: ["WebSearch"], strong: true },
    ]);
    expect(applied).toEqual(["같은 사람"]);
    expect(r).toMatchObject({ status: "ok", counters: { llmCodex: 2, llmEscalated: 1 }, model: "gpt-6.2-astra" });
    expect(ctx.logs.some((l) => l.startsWith("큰 모델로 다시 author/a1"))).toBe(true);
  });
  it("못 읽은 답 + 다시 물을 칸 → 큰 모델로 · 읽히면 적용하고 파싱 실패로 세지 않는다 · 큰 모델도 못 읽으면 종전처럼 파싱 실패", async () => {
    const esc = escalating("venue-place");
    const applied: string[] = [];
    const okRunners = createVerifyRunners("venue", { factories: [stub({ name: "venue", sel: { autoApprove: [], autoReject: [], verify: ["v1"] }, unparsedIf: (r) => r === "??", applied })] });
    const ok = await okRunners.runOne!(mkCtx(dummyDb, "verify.venue", { callLlm: scriptedLlm(reply("??"), reply("확정")).fn, callPolicies: esc }));
    expect(applied).toEqual(["확정"]);
    expect(ok.counters).toMatchObject({ vUnparsed: 0, llmEscalated: 1 });
    const attempts: string[] = [];
    const badRunners = createVerifyRunners("venue", { factories: [stub({ name: "venue", sel: { autoApprove: [], autoReject: [], verify: ["v2"] }, unparsedIf: (r) => r === "??", attempts })] });
    const twice = scriptedLlm(reply("??"));
    const bad = await badRunners.runOne!(mkCtx(dummyDb, "verify.venue", { callLlm: twice.fn, callPolicies: esc }));
    expect(twice.calls.map((c) => c.strong ?? false)).toEqual([false, true]);
    expect(bad).toMatchObject({ status: "ok", counters: { vUnparsed: 1, llmEscalated: 1 } });
    expect(attempts).toEqual(["v2:unparsed"]);
  });
  it("다시 물을 칸이 없으면(잡이 이미 전역 칸) 한 번만 — 애매한 답 그대로 적용", async () => {
    const applied: string[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, escalateIf: () => true, applied })];
    const llm = scriptedLlm(reply("애매"));
    const r = await createVerifyRunners("author", { factories }).runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(1);
    expect(applied).toEqual(["애매"]);
    expect(r.counters).not.toHaveProperty("llmEscalated");
  });
  it("다시 묻기는 그 대상의 호출 종류가 정한다 — 같은 저자 잡이어도 신원 종류에만 켜져 있으면 지금 소속 회차는 한 번만", async () => {
    const kindOf = (t: string): CallKindId => (t === "a-aff" ? "author-affiliation" : "author-identity");
    const unparsedIf = (r: string) => r === "??";
    const sel = (t: string) => ({ autoApprove: [], autoReject: [], verify: [t] });
    const identity = scriptedLlm(reply("??"), reply("확정"));
    const ok = await createVerifyRunners("author", { factories: [stub({ name: "author", sel: sel("a-id"), kindOf, unparsedIf })] })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: identity.fn, callPolicies: escalating("author-identity") }));
    expect(identity.calls.map((c) => c.strong ?? false)).toEqual([false, true]);
    expect(ok.counters).toMatchObject({ vUnparsed: 0, llmEscalated: 1 });

    const affiliation = scriptedLlm(reply("??"), reply("확정"));
    const bad = await createVerifyRunners("author", { factories: [stub({ name: "author", sel: sel("a-aff"), kindOf, unparsedIf })] })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: affiliation.fn, callPolicies: escalating("author-identity") }));
    expect(affiliation.calls.map((c) => c.strong ?? false)).toEqual([false]); // 지금 소속 종류는 다시 물을 칸이 꺼져 있다
    expect(bad.counters).toMatchObject({ vUnparsed: 1 });
    expect(bad.counters).not.toHaveProperty("llmEscalated");
  });
});

// 호출 종류와 도구는 대상이 정한다(R4) — 검증기는 도구를 선언하지 않고 kindOf(대상)만 말한다. 도구는 그 종류 선언(allowedToolsFor)이 가진다.
describe("verify.<kind> — 호출 종류와 도구는 대상의 종류에서", () => {
  it("한 잡의 대상마다 종류가 다르면 호출도 그 종류로 간다 — 저자 신원은 웹 검색, 인용 쌍 판정은 도구 없음", async () => {
    const author = scriptedLlm(reply("ok"));
    await createVerifyRunners("author", { factories: [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a-aff"] }, kindOf: () => "author-affiliation" })] })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: author.fn }));
    expect(author.calls).toEqual([{ kind: "author-affiliation", prompt: "p-a-aff", allowedTools: ["WebSearch"] }]);

    const citation = scriptedLlm(reply("ok"));
    await createVerifyRunners("citation", { factories: [stub({ name: "citation", sel: { autoApprove: [], autoReject: [], verify: ["c1"] } })] })
      .runOne!(mkCtx(dummyDb, "verify.citation", { callLlm: citation.fn }));
    expect(citation.calls).toEqual([{ kind: "citation-verify", prompt: "p-c1", allowedTools: undefined }]);
  });

  it("kindOf가 던지면 그 단위만 실패한다(로그 훅과 같은 무던짐 계약의 격리) — 호출은 나가지 않는다", async () => {
    const llm = scriptedLlm(reply("ok"));
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: llm.fn });
    const r = await createVerifyRunners("author", { factories: [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, kindOf: () => { throw new Error("종류 훅 폭발"); } })] }).runOne!(ctx);
    expect(r).toMatchObject({ status: "failed", unitId: "author/a1" });
    expect(r.error).toContain("종류 훅 폭발");
    expect(llm.calls).toHaveLength(0);
  });
});

// 종류별 기록(호출 종류 설계 §6) — 한 단위는 그 대상의 종류를 물었다. 센 값은 단위 결과의 kinds에 실리고(common.ts trackLlm.kinds), 종류별 calls의 합은 counters의 호출 수(llmClaude + llmCodex)와 같다.
describe("verify.<kind> — 종류별 기록(kinds)", () => {
  /** 대상 하나짜리 검증기 — 그 대상의 종류(kindOf)는 인자로. */
  const runnerFor = (name: "author" | "benchmark", kind: CallKindId, extra: Partial<Stub> = {}) =>
    createVerifyRunners(name, { factories: [stub({ name, sel: { autoApprove: [], autoReject: [], verify: ["t1"] }, kindOf: () => kind, ...extra })] });
  const tally = (over: Partial<Record<"calls" | "escalated" | "fallbacks" | "units" | "unitsFailed" | "unreadable", number>> & { byModel?: Record<string, number> } = {}) =>
    ({ calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage(), ...over });
  const sumHolds = (r: UnitResult) => expect(kindCallsTotal(r.kinds)).toBe(llmCallsOf(r.counters));

  it("한 단위 = 그 대상의 종류 하나 — 호출 1 · 답한 공급자:모델 · 단위 1 · 실패 0(종류는 대상마다: 같은 저자 잡도 지금 소속 단위는 지금 소속 칸)", async () => {
    const llm = scriptedLlm(reply("ok", { provider: "codex", model: "gpt-6.1-terra" }));
    const r = await runnerFor("author", "author-affiliation").runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn }));
    expect(r.kinds).toEqual({ "author-affiliation": tally({ calls: 1, byModel: { "codex:gpt-6.1-terra": 1 } }) });
    sumHolds(r);
  });

  it("한 잡의 두 종류는 단위마다 따로 센다 — 두 단위를 묶음 행처럼 더하면 종류별 단위 수가 된다(저자 신원 4 · 지금 소속 2의 재료)", async () => {
    const identity = await runnerFor("author", "author-identity").runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("ok")).fn }));
    const affiliation = await runnerFor("author", "author-affiliation").runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("ok", { model: "opus" })).fn }));
    expect(Object.keys(identity.kinds ?? {})).toEqual(["author-identity"]);
    expect(Object.keys(affiliation.kinds ?? {})).toEqual(["author-affiliation"]);
    expect(mergeKindTallies(identity.kinds, affiliation.kinds)).toEqual({
      "author-identity": tally({ calls: 1, byModel: { "claude:sonnet": 1 } }),
      "author-affiliation": tally({ calls: 1, byModel: { "claude:opus": 1 } }),
    });
  });

  it("큰 모델로 다시 — 같은 종류가 호출 2 · 답한 모델이 둘 · escalated 1(counters llmEscalated와 같은 호출) · 단위는 여전히 1", async () => {
    const applied: string[] = [];
    const llm = scriptedLlm(reply("애매", { provider: "codex", model: "gpt-6.2-sol" }), reply("같은 사람", { provider: "codex", model: "gpt-6.2-astra" }));
    const r = await runnerFor("author", "author-identity", { escalateIf: (v) => v === "애매", applied })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn, callPolicies: escalating("author-identity") }));
    expect(r.kinds).toEqual({ "author-identity": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1 }) });
    expect(r.counters).toMatchObject({ llmCodex: 2, llmEscalated: 1 });
    sumHolds(r);
  });

  it("폴백이 답한 호출은 fallbacks로 세고 답한 쪽(폴백) 모델로 센다", async () => {
    const llm = scriptedLlm(reply("ok", { provider: "codex", model: "gpt-6.2-sol", fellBack: true }));
    const r = await runnerFor("benchmark", "benchmark-verify").runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: llm.fn }));
    expect(r.kinds).toEqual({ "benchmark-verify": tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 }, fallbacks: 1 }) });
    expect(r.counters).toMatchObject({ llmCodex: 1, llmFallbacks: 1 });
    sumHolds(r);
  });

  it("한도로 멈춘 단위(blocked)는 실패로 세지 않는다 — 앞서 답이 온 호출은 센다 · 막힌 호출은 안 센다", async () => {
    const llm = scriptedLlm(reply("애매", { provider: "codex", model: "gpt-6.2-sol" }), () => { throw new LimitError("codex", null, "rate limit"); });
    const r = await runnerFor("author", "author-identity", { escalateIf: () => true })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn, callPolicies: escalating("author-identity") }));
    expect(r).toMatchObject({ status: "blocked", unitId: "author/t1" });
    expect(r.kinds).toEqual({ "author-identity": tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 } }) });
    sumHolds(r);
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError)만 낸 단위도 그 종류의 단위 1이다 — 호출 0 · 모델 칸 비고 · 실패 0", async () => {
    const llm = scriptedLlm(() => { throw new ProviderPausedError("codex", null, "저자 신원 확인·프로필 — 쓸 공급자가 정지 중이다(codex ~… · 폴백 없음)"); });
    const r = await runnerFor("author", "author-identity").runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn }));
    expect(r).toMatchObject({ status: "blocked", blocker: "paused" });
    expect(r.kinds).toEqual({ "author-identity": tally() });
    sumHolds(r);
  });

  it("호출이 답 없이 죽어 실패한 단위 — 그 종류의 단위 1 · 실패 1 · 호출 0(답이 없었다)", async () => {
    const r = await runnerFor("author", "author-affiliation").runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(() => { throw new Error("CLI 고장"); }).fn }));
    expect(r.status).toBe("failed");
    expect(r.kinds).toEqual({ "author-affiliation": tally({ unitsFailed: 1 }) });
    sumHolds(r);
  });

  it("던지지 않는 failed 착지(사람 우선)도 실패한 단위 — 호출은 있었으므로 calls 1", async () => {
    const r = await runnerFor("benchmark", "benchmark-verify", { applyFailed: true }).runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: scriptedLlm(reply("ok")).fn }));
    expect(r.status).toBe("failed");
    expect(r.kinds).toEqual({ "benchmark-verify": tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unitsFailed: 1 }) });
    sumHolds(r);
  });

  // 못 읽은 답은 이 잡들에서 "판정 없음"이다(단위 상태 ok·partial — 잡 요약은 vUnparsed로 따로 센다). 종류별 기록도 같은 말이다: unitsFailed는 단위 상태가 failed인 단위(잡의 unitsFailed와 같은 뜻)이고,
  // 끝내 못 읽은 답은 unreadable로 따로 센다(큰 모델로 다시 물을 수 있는 종류는 다시 물은 뒤에도) — 값은 잡 요약의 vUnparsed와 같다.
  it("못 읽은 답(파싱 실패) — 큰 모델로 다시 물은 뒤에도 못 읽으면 unreadable 1 · 단위 상태는 그대로라 unitsFailed 0 · 값이 잡 요약의 vUnparsed와 같다", async () => {
    const llm = scriptedLlm(reply("??", { provider: "codex", model: "gpt-6.2-sol" }), reply("??", { provider: "codex", model: "gpt-6.2-astra" }));
    const r = await runnerFor("author", "author-identity", { unparsedIf: (v) => v === "??" })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn, callPolicies: escalating("author-identity") }));
    expect(r).toMatchObject({ status: "ok", counters: { vUnparsed: 1, llmEscalated: 1 } });
    expect(r.kinds).toEqual({ "author-identity": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, unreadable: 1 }) });
    expect(r.kinds!["author-identity"]!.unreadable).toBe(r.counters.vUnparsed);
    sumHolds(r);
  });

  it("다시 물을 칸이 없는 종류는 첫 답이 못 읽히면 그대로 unreadable 1(호출 1) · 큰 모델로 다시 물어 읽히면 0 · 애매한 답을 다시 물었다가 못 읽혀도 앞 답을 쓰니 0(최종 답이 읽혔다)", async () => {
    const plain = await runnerFor("author", "author-identity", { unparsedIf: (v) => v === "??" })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("??")).fn }));
    expect(plain.kinds).toEqual({ "author-identity": tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unreadable: 1 }) });
    expect(plain.counters).toMatchObject({ vUnparsed: 1 });
    clearUnitCooldowns();

    const rescued = await runnerFor("author", "author-identity", { unparsedIf: (v) => v === "??" })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("??"), reply("같은 사람", { model: "opus" })).fn, callPolicies: escalating("author-identity") }));
    expect(rescued.kinds).toEqual({ "author-identity": tally({ calls: 2, byModel: { "claude:sonnet": 1, "claude:opus": 1 }, escalated: 1 }) });
    expect(rescued.counters).toMatchObject({ vUnparsed: 0 });
    clearUnitCooldowns();

    const kept = await runnerFor("author", "author-identity", { unparsedIf: (v) => v === "??", escalateIf: (v) => v === "애매" })
      .runOne!(mkCtx(dummyDb, "verify.author", { callLlm: scriptedLlm(reply("애매"), reply("??", { model: "opus" })).fn, callPolicies: escalating("author-identity") }));
    expect(kept.kinds).toEqual({ "author-identity": tally({ calls: 2, byModel: { "claude:sonnet": 1, "claude:opus": 1 }, escalated: 1 }) });
    expect(kept.counters).toMatchObject({ vUnparsed: 0 });
  });

  it("호출을 안 한 단위(auto 버킷만 · 호출 전에 던진 단위)는 종류를 하나도 안 물었다 — 칸이 비어 있다(지어내지 않는다)", async () => {
    const auto = await createVerifyRunners("benchmark", { factories: [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: [] } })] })
      .runOne!(mkCtx(dummyDb, "verify.benchmark"));
    expect(auto).toMatchObject({ status: "ok", unitId: "benchmark/auto" });
    expect(auto.kinds ?? {}).toEqual({});

    const llm = scriptedLlm(reply("ok"));
    const boom = await runnerFor("author", "author-identity", { kindOf: () => { throw new Error("종류 훅 폭발"); } }).runOne!(mkCtx(dummyDb, "verify.author", { callLlm: llm.fn }));
    expect(boom.status).toBe("failed");
    expect(boom.kinds ?? {}).toEqual({});
    expect(llm.calls).toHaveLength(0);
  });
});
