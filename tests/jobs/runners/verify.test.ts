/**
 * verify.<kind> 잡 러너 — 검증기마다 잡 하나(설계 §2 예산 기아 해소: 벤치마크가 verify 예산을 다 써
 * 저자 113명이 0/113이던 자리). 검증기 의미는 각자 테스트가 지키므로 여기는 스텁 팩토리(db 무접촉)로
 * 러너 계약만 본다: kind 선택·auto 버킷 선처리(호출 0)·verify 1종(호출 1)·한도 blocked(구 runVerify가
 * 삼키던 LimitError)·파싱 실패/예외의 억제·noteAttempt·선별 격리.
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../../helpers/db";
import type { Verifier, VerifierFactory, VerifierSelection } from "@/verify/verifier";
import { LimitError } from "@/notes/llm-limit";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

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
};

/** 실물 select 계약 동형: verify 버킷만 limit으로 자른다(auto는 무제한). noteAttempt는 기록만. */
function stub(spec: Stub): VerifierFactory {
  return () => ({
    name: spec.name,
    allowedTools: ["WebSearch"],
    async select(_db, limit) {
      if (spec.failSelect) throw new Error("선별 폭발");
      return { ...spec.sel, verify: spec.sel.verify.slice(0, Math.max(0, limit)) };
    },
    buildPrompt: async (_db, target) => `p-${String(target)}`,
    parse: (raw) => (spec.parseNull ? null : raw),
    apply: async (_db, target) => ({ outcome: "created" as const, slug: String(target), cards: 1 }),
    applyAutoApprove: async (_db, target) => {
      if (spec.failAuto) throw new Error("auto 폭발");
      return { outcome: "autoApproved" as const, slug: String(target), cards: 1 };
    },
    applyAutoReject: async (_db, target) => ({ outcome: "autoRejected" as const, slug: String(target), cards: 1 }),
    targetLabel: (target) => String(target),
    cardCount: () => 1,
    resultLogParts: () => [],
    noteAttempt: async (_db: Db, target: unknown, cause: "unparsed" | "failed") => {
      spec.attempts?.push(`${String(target)}:${cause}`);
    },
  } satisfies Verifier<unknown, unknown>);
}

describe("verify.<kind> — 선택·단위", () => {
  it("kind별로 자기 검증기만 본다 — hasWork = auto + verify 대상 수 · 목록에 없는 kind는 0", async () => {
    const factories = [
      stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: ["b1", "b2"] } }),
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
    expect(llm.calls).toEqual([{ prompt: "p-b1", allowedTools: ["WebSearch"] }]);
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
  it("빈 DB에서 세 kind 모두 hasWork 0 · 실패 로그 없음(조립·선별이 kind 이름과 맞물린다)", async () => {
    const db = await createTestDb();
    for (const kind of ["benchmark", "author", "institution"] as const) {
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

  it("선별이 던지면 hasWork 0(검증기 격리) · runOne은 failed", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: [] }, failSelect: true })];
    const runners = createVerifyRunners("benchmark", { factories });
    const ctx = mkCtx(dummyDb, "verify.benchmark");
    expect(await runners.hasWork(ctx)).toBe(0);
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "failed", unitId: "benchmark/?" });
    expect(ctx.logs.some((l) => l.includes("선별 폭발"))).toBe(true);
  });
});
