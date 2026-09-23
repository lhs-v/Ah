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
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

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
