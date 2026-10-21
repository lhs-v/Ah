/**
 * recommend 잡 러너(추천 스펙 §0·§5 · 브리프 E) — PGlite + 가짜 S2·embed(실 네트워크 0). 회차의 뜻은 profile·pool·rank 테스트가 지키고
 * 여기서는 배선을 본다: 관심 모델 캐시(없으면 계산) → 풀 보충 → 묶음(트리거 weekly·manual) · 처리 안 된 묶음이 있으면 풀만(skippedUnconsumed) ·
 * 다 처리하면 다음 회차가 새로 뽑는다 · counters · 던지면 failed.
 */
import { describe, it, expect } from "vitest";
import { desc, eq } from "drizzle-orm";
import { anchors, embeddings, interestProfile, paperReferences, papers, paperTasks, recommendationBatches, recommendations, tasks } from "@/db/schema";
import { createTestDb, type TestDb } from "../../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { createRecommendRunners } from "@/jobs/runners/recommend";
import type { S2CandidatePaper } from "@/ingest/semantic-scholar";
import { mkCtx } from "./ctx-fixture";

const NOW = new Date("2026-10-21T12:00:00Z");

async function world() {
  const db = await createTestDb();
  const model = embedModelName();
  const [pa] = await db.insert(papers).values({ title: "A", s2Id: "SA", citationCount: 5, status: "ready" }).returning();
  const [pb] = await db.insert(papers).values({ title: "B", s2Id: "SB", status: "ready" }).returning();
  await db.insert(embeddings).values([{ paperId: pa.id, model, vector: [1, 0, 0] }, { paperId: pb.id, model, vector: [0, 1, 0] }]);
  const [t] = await db.insert(tasks).values({ slug: "spatial", name: "Spatial" }).returning();
  await db.insert(paperTasks).values({ paperId: pa.id, taskId: t.id });
  await db.insert(anchors).values({ kind: "task", entityId: t.id, position: 0 });
  await db.insert(paperReferences).values(["G1", "G2", "G3"].map((s2) => ({ paperId: pa.id, citedS2Id: s2, citedTitle: `Gap ${s2}` })));
  return { db };
}

/** now는 부를 때마다 1분씩 간다 — 묶음 created_at이 회차마다 달라야 "최신 묶음"이 갈린다(실전과 같다). */
function runners() {
  const rec: string[] = [];
  let tick = 0;
  const r = createRecommendRunners({
    now: () => new Date(NOW.getTime() + 60_000 * tick++),
    s2Recommend: async (s2Id) => { rec.push(s2Id); return []; },
    s2Get: async (s2Id): Promise<S2CandidatePaper> => ({ s2Id, title: `Gap ${s2Id}`, abstract: "abs", year: 2024, citationCount: 3, arxivId: null, firstAuthor: null }),
  });
  return { r, rec };
}
const embed = async () => [1, 0, 0]; // 후보 전부 앵커 쪽
const batches = (db: TestDb) => db.select().from(recommendationBatches).orderBy(desc(recommendationBatches.createdAt));

describe("recommend 잡", () => {
  it("hasWork는 상수 1(주기만 본다)", async () => {
    const { r } = runners();
    expect(await r.hasWork(mkCtx({}, "recommend"))).toBe(1);
  });

  it("첫 회차 — 관심 모델을 계산해 캐시하고, 풀을 채워 weekly 묶음을 만든다(같은 중심 2편 상한)", async () => {
    const { db } = await world();
    const { r, rec } = runners();
    const ctx = mkCtx(db, "recommend", { embed });
    const out = await r.runRound!(ctx);
    expect(out).toMatchObject({ status: "ok", unitCount: 1 });
    expect(out.counters).toMatchObject({ candidates: 3, added: 3, embedded: 3, fetched: 3, s2Calls: 4, picks: 2, slotFallbacks: 0, skippedUnconsumed: 0, profileRebuilt: 1, budgetHit: 0 });
    expect(rec).toEqual(["SA"]); // 앵커 대표 논문
    expect((await db.select().from(interestProfile)).length).toBe(1);
    const [b] = await batches(db);
    expect(b).toMatchObject({ trigger: "weekly", poolSize: 3 });
    expect(b.profile.centroids.map((c) => c.kind)).toContain("anchor_task");
    const rows = await db.select().from(recommendations).where(eq(recommendations.batchId, b.id)).orderBy(recommendations.position);
    expect(rows.map((x) => [x.position, x.slot, x.action])).toEqual([[0, "exploit", null], [1, "exploit", null]]);
    expect(rows[0].reason).toMatch(/^앵커 'Spatial'와 가까움\(1\.00\) · 서재 1편이 인용$/);
    expect(ctx.logs.some((l) => l.startsWith("추천 완료"))).toBe(true);
  });

  it("처리 안 된 묶음이 있으면 주기 회차는 새로 뽑지 않고 풀만 보충 · 수동 회차는 manual 묶음을 만든다 · 캐시가 신선하면 다시 계산하지 않는다", async () => {
    const { db } = await world();
    const { r } = runners();
    await r.runRound!(mkCtx(db, "recommend", { embed }));
    const again = await r.runRound!(mkCtx(db, "recommend", { embed }));
    expect(again.counters).toMatchObject({ skippedUnconsumed: 1, picks: 0, profileRebuilt: 0 });
    expect(await batches(db)).toHaveLength(1);
    const manual = await r.runRound!(mkCtx(db, "recommend", { embed, manual: true }));
    expect(manual.counters).toMatchObject({ skippedUnconsumed: 0, picks: 2 });
    const all = await batches(db);
    expect(all.map((b) => b.trigger).sort()).toEqual(["manual", "weekly"]);
  });

  it("묶음을 다 처리하면 다음 주기 회차가 새로 뽑는다 — 무시한 후보는 빠진다", async () => {
    const { db } = await world();
    const { r } = runners();
    await r.runRound!(mkCtx(db, "recommend", { embed }));
    const first = await db.select().from(recommendations);
    await db.update(recommendations).set({ action: "dismissed", actedAt: NOW });
    const next = await r.runRound!(mkCtx(db, "recommend", { embed }));
    expect(next.counters).toMatchObject({ skippedUnconsumed: 0, picks: 1, candidates: 1 });
    const [latest] = await batches(db);
    const rows = await db.select().from(recommendations).where(eq(recommendations.batchId, latest.id));
    expect(rows.map((x) => x.s2Id)).not.toContain(first[0].s2Id);
    expect(rows.map((x) => x.s2Id)).not.toContain(first[1].s2Id);
  });

  it("회차가 던지면 failed + 사유(러너는 던지지 않는다)", async () => {
    const { r } = runners();
    const ctx = mkCtx({}, "recommend", { embed });
    const out = await r.runRound!(ctx);
    expect(out.status).toBe("failed");
    expect(out.unitCount).toBe(0);
    expect(typeof out.error).toBe("string");
    expect(ctx.logs.some((l) => l.startsWith("실패 추천"))).toBe(true);
  });
});
