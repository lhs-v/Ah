/**
 * enrich 잡 러너 — 개념·분야·벤치마크 **1종**이 한 단위. 선별은 selectEnrichTargetsWithStats 그대로,
 * 배선은 runEnrich 그대로(상한·기준선 계약은 tests/notes/run-enrich.test.ts가 지킨다). 여기서 보는 것은
 * 한 단위 계약·EnrichTally 칸 카운터·한도 blocked·실패 억제뿐이다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes, methods, paperMethods, entitySections, entityRevisions } from "@/db/schema";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION, ENRICH_PROMPT_VERSION } from "@/notes/prompts";
import { sourceHashOf } from "@/notes/ingest-note";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { kindCallsTotal } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { enrichRunners } from "@/jobs/runners/enrich";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { escalating, mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

/** 종류별 기록(호출 종류 설계 §6)의 한 칸 — 한 단위가 절 보강 종류를 물었으니 units 1. */
const tally = (over: Partial<Record<"calls" | "escalated" | "fallbacks" | "units" | "unitsFailed" | "unreadable", number>> & { byModel?: Record<string, number> } = {}) =>
  ({ calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage(), ...over });

/** 개념 1종 + 노트 있는 논문 1편(재료 = 링크 ∧ 노트 — enrich-targets linkedEntities 도크). filled = 네 절을 다 채운 개념(빈 칸 없음 —
 *  못 읽은 답이 종전처럼 빈손 착지하는 경우 · 2026-12-02부터 빈 칸이 있으면 못 읽은 답은 기록하지 않는다). */
async function seedConcept(slug: string, opts: { filled?: boolean } = {}) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const [p] = await db.insert(papers).values({ title: `${slug} 논문`, status: "ready", mapStatus: "active", fullText: "x" }).returning();
  await db.insert(paperNotes).values({
    paperId: p.id, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, suggestVersion: SUGGEST_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
    sections: { background: { md: `이 논문은 ${slug}를 배경으로 쓴다.`, anchors: [], status: "ok" } },
  });
  await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
  if (opts.filled)
    for (const k of ENRICH_SECTION_KEYS)
      await db.insert(entitySections).values({ entityKind: "method", entityId: m.id, sectionKey: k, text: `${k} 옛 본문`, actor: "llm", passDVersion: ENRICH_PROMPT_VERSION });
  return m;
}

const PROPOSE = JSON.stringify(
  Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "새 논문 반영" }])),
);

describe("enrich 잡", () => {
  it("hasWork = 보강 대상 수 · runOne은 1종을 보강하고 EnrichTally 칸을 카운터로 싣는다", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(reply(PROPOSE));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({
      status: "ok", unitId: "method/softmax", provider: "claude", model: "sonnet",
      counters: { targetsD: 1, doneD: 1, failedD: 0, dSectionSumMismatch: 0, llmClaude: 1 },
    });
    expect(llm.calls).toHaveLength(1);
    expect(llm.kindsCalled).toEqual(["concept-sections"]); // 개념·태스크·벤치마크 어느 종이든 한 종류
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 1, byModel: { "claude:sonnet": 1 } }) });
    expect(kindCallsTotal(r.kinds)).toBe(llmCallsOf(r.counters));
    expect(await enrichRunners.hasWork(ctx)).toBe(0); // 기준선이 전진했다
  });

  it("LimitError → blocked · 억제하지 않는다(hasWork 그대로)", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(() => { throw new LimitError("codex", null, "rate limit"); });
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: "method/softmax", provider: "codex", resetAt: null });
    expect(r.kinds).toEqual({ "concept-sections": tally() }); // 한도는 실패가 아니다 · 막힌 호출은 안 센다
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError) → blocked지만 한도가 아니다 — blocker paused · 공급자 칸 없음 · 억제하지 않는다", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(() => { throw new ProviderPausedError("codex", null, "개념 페이지 글 보강 — 쓸 공급자가 정지 중이다(codex ~… · 폴백 없음)"); });
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: "method/softmax", blocker: "paused" });
    expect(r.kinds).toEqual({ "concept-sections": tally() });
    expect(r).not.toHaveProperty("provider");
    expect(r).not.toHaveProperty("resetAt");
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
  });

  it("일반 실패 → failed + 억제(hasWork 0·빈손) · manual은 억제를 건너 다시 시도", async () => {
    await seedConcept("softmax");
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: bad.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "method/softmax", counters: { failedD: 1, doneD: 0 } });
    expect(r.kinds).toEqual({ "concept-sections": tally({ unitsFailed: 1 }) }); // 호출이 답 없이 죽었다 — 단위·실패는 세고 호출은 안 센다
    expect(r.error).toContain("CLI 고장");
    expect(await enrichRunners.hasWork(mkCtx(db, "enrich"))).toBe(0);
    // callLlm 기본값은 던지는 목 — 빈손(unitId "")이 나왔다 = 호출 0
    expect((await enrichRunners.runOne!(mkCtx(db, "enrich"))).unitId).toBe("");

    const good = scriptedLlm(reply(PROPOSE));
    const again = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: good.fn, manual: true }));
    expect(again).toMatchObject({ status: "ok", unitId: "method/softmax" });
  });
});

// 어려우면 큰 모델로 다시(2026-11-26) — 절 보강은 못 읽은 답도 기준선을 남겨(빈손 착지) 새 논문이 들기 전엔 다시 묻지 않는다: 그 자리에서 큰 모델로.
describe("enrich 잡 — 어려우면 큰 모델로 다시", () => {
  const ESC = escalating("concept-sections");
  const fast = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-sol" });
  const strong = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-astra" });
  const N = ENRICH_SECTION_KEYS.length;
  const JAPANESE = JSON.stringify({
    ...JSON.parse(PROPOSE),
    definition: { text: "これはソフトマックス関数についての説明であり、確率分布を作るためのものである。", reason: "新しい論文" },
  });

  it("못 읽은 답 → 같은 프롬프트·도구로 큰 모델에 · 큰 모델의 절을 쓴다 · llmEscalated 1", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(fast("보강할 내용을 찾지 못했습니다."), strong(PROPOSE));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn, callPolicies: ESC });
    const r = await enrichRunners.runOne!(ctx);
    expect(llm.calls[1]).toEqual({ ...llm.calls[0], strong: true });
    expect(r).toMatchObject({ status: "ok", model: "gpt-6.2-astra", counters: { doneD: 1, dCreated: N, dUnparsed: 0, llmCodex: 2, llmEscalated: 1 } });
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1 }) });
    expect(ctx.logs.some((l) => l.startsWith("큰 모델로 다시 method/softmax — 못 읽은 답"))).toBe(true);
  });

  it("한국어가 아닌 절이 있으면 큰 모델로 · 큰 모델도 못 읽으면 앞 답을 쓴다(그 절은 언어 문턱이 unparsed로 센다 · 글이 있는 개념)", async () => {
    await seedConcept("softmax", { filled: true });
    const llm = scriptedLlm(fast(JAPANESE), strong("garbled"));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn, callPolicies: ESC });
    const r = await enrichRunners.runOne!(ctx);
    expect(llm.calls).toHaveLength(2);
    expect(r).toMatchObject({ status: "ok", model: "gpt-6.2-astra", counters: { dUpdated: N - 1, dUnparsed: 1, llmEscalated: 1 } });
    // 최종 답(앞 답)은 파서가 읽었다 — 한 절이 언어 문턱에 걸려 dUnparsed로 셌어도 못 읽은 답(unreadable)이 아니다
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1 }) });
    expect(ctx.logs.some((l) => l.includes("한국어가 아닌 절: definition"))).toBe(true);
  });

  it("다시 물을 칸이 없으면 한 번만 — 못 읽은 답은 종전처럼 빈손 착지(전 절 unparsed · 글이 있는 개념)", async () => {
    await seedConcept("softmax", { filled: true });
    const llm = scriptedLlm(reply("보강할 내용을 찾지 못했습니다."));
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(1);
    expect(r).toMatchObject({ status: "ok", counters: { dUnparsed: N } });
    expect(r.counters).not.toHaveProperty("llmEscalated");
    // 못 읽은 답(전 절 unparsed — 파서가 알아본 칸이 하나도 없다)은 종류별 기록에 unreadable로 선다. 단위 상태는 ok라 unitsFailed는 0이다(판정 없음 ≠ 실패)
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unreadable: 1 }) });
  });

  it("못 읽은 답을 큰 모델로 다시 물어도 못 읽으면 unreadable은 한 번(질문 하나의 최종 답) — 호출은 둘 다 센다", async () => {
    await seedConcept("softmax", { filled: true });
    const llm = scriptedLlm(fast("보강할 내용을 찾지 못했습니다."), strong("그래도 못 찾았습니다."));
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: llm.fn, callPolicies: ESC }));
    expect(llm.calls).toHaveLength(2);
    expect(r).toMatchObject({ status: "ok", counters: { dUnparsed: N, llmEscalated: 1 } });
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, unreadable: 1 }) });
  });
});

// 2026-12-02 사용자 "1, 2번 개선해주고" — 빈 칸(처음 쓰는 절)에 no_change를 받지 않는다(run-enrich.ts RunEnrichResult). 빈 칸을 비운 답은 기록하지
// 않는다: 회차는 ok(판정 없음 ≠ 실패 — 검증 잡의 vUnparsed와 같은 꼴), dUnanswered 칸에 세고, 그 종은 잠시 건너뛴다(단위 억제 — 연속 5회면 포기).
describe("enrich 잡 — 빈 칸을 비운 답", () => {
  const ESC = escalating("concept-sections");
  const ALL_NO_CHANGE = JSON.stringify(Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, "no_change"])));
  const NOT_FOUND = JSON.stringify(Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { not_found: "발췌에 이 개념을 다룬 대목이 없다" }])));

  it("큰 모델도 비우면 기록하지 않는다 — 회차 ok · dUnanswered 1 · 로그 · 그 종은 잠시 건너뛴다(hasWork 0)", async () => {
    const m = await seedConcept("softmax");
    const llm = scriptedLlm(reply(ALL_NO_CHANGE, { provider: "codex", model: "gpt-6.2-sol" }), reply(ALL_NO_CHANGE, { provider: "codex", model: "gpt-6.2-astra" }));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn, callPolicies: ESC });
    const r = await enrichRunners.runOne!(ctx);
    expect(llm.calls).toHaveLength(2);
    expect(r).toMatchObject({ status: "ok", unitId: "method/softmax", counters: { targetsD: 1, doneD: 0, failedD: 0, dUnanswered: 1, llmEscalated: 1 } });
    // 칸을 비운 답은 파서가 읽은 답이다(전 칸 no_change) — 못 읽은 답(unreadable)이 아니라 dUnanswered가 센다. 단위 상태는 ok라 unitsFailed도 0이다.
    expect(r.kinds).toEqual({ "concept-sections": tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, unreadable: 0 }) });
    expect(ctx.logs.some((l) => l.startsWith(`큰 모델로 다시 method/softmax — 빈 칸을 비운 답: ${ENRICH_SECTION_KEYS.join(", ")}`))).toBe(true);
    expect(ctx.logs.some((l) => l.startsWith("빈 칸을 비운 답 method/softmax — 기록하지 않고 잠시 건너뛴다"))).toBe(true);
    expect(await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, m.id))).toEqual([]);
    expect(await enrichRunners.hasWork(mkCtx(db, "enrich"))).toBe(0); // 억제 — 다음 판정에 다시 뽑히지 않는다
  });

  // 처음 쓰는 칸이 있는 개념에 못 읽은 답이 오면 전 칸이 비어 이 길로도 나온다(dUnanswered) — 파서가 못 읽은 것이므로 못 읽은 답(unreadable)도 선다.
  // 읽힌 답이 칸을 비운 위 경우와 갈리는 지점이 이 판정이다(파서가 알아본 칸이 하나라도 있나 — ingest-enrich.ts enrichOutputReadable).
  it("못 읽은 답은 빈 칸을 비운 답으로도 나온다 — 두 칸이 같이 선다(dUnanswered · unreadable) · 읽힌 채 칸을 비운 답은 unreadable이 아니다", async () => {
    await seedConcept("softmax");
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: scriptedLlm(reply("JSON이 아님")).fn }));
    expect(r).toMatchObject({ status: "ok", counters: { doneD: 0, dUnanswered: 1 } });
    expect(r.kinds).toEqual({ "concept-sections": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 1, ...noUsage() } });

    clearUnitCooldowns();
    const read = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: scriptedLlm(reply(ALL_NO_CHANGE)).fn, manual: true }));
    expect(read).toMatchObject({ status: "ok", counters: { dUnanswered: 1 } });
    expect(read.kinds!["concept-sections"]!.unreadable).toBe(0); // 파서가 읽었다(no_change) — 비운 답일 뿐이다
  });

  it("빈 칸을 not_found로 답하면 기록한다 — dNotFound 칸 · 기준선 전진(hasWork 0)", async () => {
    await seedConcept("softmax");
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: scriptedLlm(reply(NOT_FOUND)).fn }));
    expect(r).toMatchObject({ status: "ok", counters: { doneD: 1, dNotFound: ENRICH_SECTION_KEYS.length, dUnanswered: 0, dSectionSumMismatch: 0 } });
    expect(await enrichRunners.hasWork(mkCtx(db, "enrich"))).toBe(0);
  });
});

