/**
 * enrich 잡 러너 — 개념·분야·벤치마크 **1종**이 한 단위. 선별은 selectEnrichTargetsWithStats 그대로,
 * 배선은 runEnrich 그대로(상한·기준선 계약은 tests/notes/run-enrich.test.ts가 지킨다). 여기서 보는 것은
 * 한 단위 계약·EnrichTally 칸 카운터·한도 blocked·실패 억제뿐이다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes, methods, paperMethods } from "@/db/schema";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "@/notes/prompts";
import { sourceHashOf } from "@/notes/ingest-note";
import { LimitError } from "@/notes/llm-limit";
import { enrichRunners } from "@/jobs/runners/enrich";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { jobPolicy, mkCtx, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

/** 개념 1종 + 노트 있는 논문 1편(재료 = 링크 ∧ 노트 — enrich-targets linkedEntities 도크). */
async function seedConcept(slug: string) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const [p] = await db.insert(papers).values({ title: `${slug} 논문`, status: "ready", mapStatus: "active", fullText: "x" }).returning();
  await db.insert(paperNotes).values({
    paperId: p.id, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, suggestVersion: SUGGEST_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
    sections: { background: { md: `이 논문은 ${slug}를 배경으로 쓴다.`, anchors: [], status: "ok" } },
  });
  await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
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
    expect(await enrichRunners.hasWork(ctx)).toBe(0); // 기준선이 전진했다
  });

  it("LimitError → blocked · 억제하지 않는다(hasWork 그대로)", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(() => { throw new LimitError("codex", null, "rate limit"); });
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: "method/softmax", provider: "codex", resetAt: null });
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
  });

  it("일반 실패 → failed + 억제(hasWork 0·빈손) · manual은 억제를 건너 다시 시도", async () => {
    await seedConcept("softmax");
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: bad.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "method/softmax", counters: { failedD: 1, doneD: 0 } });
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
  const ESC = jobPolicy("enrich", { provider: "codex", model: "gpt-6.2-sol", escalation: { model: null, effort: null } });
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
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn, policy: ESC });
    const r = await enrichRunners.runOne!(ctx);
    expect(llm.calls[1]).toEqual({ ...llm.calls[0], strong: true });
    expect(r).toMatchObject({ status: "ok", model: "gpt-6.2-astra", counters: { doneD: 1, dCreated: N, dUnparsed: 0, llmCodex: 2, llmEscalated: 1 } });
    expect(ctx.logs.some((l) => l.startsWith("큰 모델로 다시 method/softmax — 못 읽은 답"))).toBe(true);
  });

  it("한국어가 아닌 절이 있으면 큰 모델로 · 큰 모델도 못 읽으면 앞 답을 쓴다(그 절은 언어 문턱이 unparsed로 센다)", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(fast(JAPANESE), strong("garbled"));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn, policy: ESC });
    const r = await enrichRunners.runOne!(ctx);
    expect(llm.calls).toHaveLength(2);
    expect(r).toMatchObject({ status: "ok", model: "gpt-6.2-astra", counters: { dCreated: N - 1, dUnparsed: 1, llmEscalated: 1 } });
    expect(ctx.logs.some((l) => l.includes("한국어가 아닌 절: definition"))).toBe(true);
  });

  it("다시 물을 칸이 없으면 한 번만 — 못 읽은 답은 종전처럼 빈손 착지(전 절 unparsed)", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(reply("보강할 내용을 찾지 못했습니다."));
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(1);
    expect(r).toMatchObject({ status: "ok", counters: { dUnparsed: N } });
    expect(r.counters).not.toHaveProperty("llmEscalated");
  });
});
