/**
 * recommend 잡 러너(추천 스펙 §0·§5·§5b · 1묶음 브리프 E · 2묶음 A) — PGlite + 가짜 S2·embed·LLM(실 네트워크 0). 회차의 뜻은 profile·pool·rank·
 * llm-hint 테스트가 지키고 여기서는 배선을 본다: hasWork = 마지막 전체 회차 + 7일 · 관심 모델 캐시(없으면 계산) → 풀 보충(검색 포함) → LLM 가점 →
 * 묶음(트리거 weekly·manual) · 처리 안 된 묶음이 있으면 풀만(skippedUnconsumed) · 다 처리하면 다음 회차가 새로 뽑는다 · counters · 한도면 blocked ·
 * 던지면 failed.
 */
import { describe, it, expect } from "vitest";
import { desc, eq } from "drizzle-orm";
import {
  anchors, embeddings, interestProfile, jobRuns, paperCaptures, paperReferences, papers, paperTasks, recommendationBatches, recommendationCandidates,
  recommendations, tasks,
} from "@/db/schema";
import { createTestDb, type TestDb } from "../../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { refreshInterestProfile } from "@/recommend/profile";
import { createRecommendRunners } from "@/jobs/runners/recommend";
import type { S2CandidatePaper } from "@/ingest/semantic-scholar";
import { mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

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

/** now는 부를 때마다 1분씩 간다 — 묶음 created_at이 회차마다 달라야 "최신 묶음"이 갈린다(실전과 같다). search = 검색 원천의 가짜 응답. */
function runners(search: S2CandidatePaper[] = []) {
  const rec: string[] = [];
  const searched: string[] = [];
  let tick = 0;
  const r = createRecommendRunners({
    now: () => new Date(NOW.getTime() + 60_000 * tick++),
    s2Recommend: async (s2Id) => { rec.push(s2Id); return []; },
    s2Get: async (s2Id): Promise<S2CandidatePaper> => ({ s2Id, title: `Gap ${s2Id}`, abstract: "abs", year: 2024, citationCount: 3, arxivId: null, firstAuthor: null }),
    s2Search: async (label) => { searched.push(label); return search; },
  });
  return { r, rec, searched };
}
const embed = async () => [1, 0, 0]; // 후보 전부 앵커 쪽
const batches = (db: TestDb) => db.select().from(recommendationBatches).orderBy(desc(recommendationBatches.createdAt));
const DAY = 86_400_000;

describe("recommend 잡", () => {
  it("hasWork — 전체 회차가 없거나 마지막 전체 회차(ok · poolRefreshed 1 또는 칸 없음)에서 7일이 지났으면 1", async () => {
    const db = await createTestDb();
    const { r } = runners();
    const ctx = mkCtx(db, "recommend");
    expect(await r.hasWork(ctx)).toBe(1);
    const at = (days: number) => new Date(NOW.getTime() - days * DAY);
    // 1묶음 행(poolRefreshed 칸 없음)도 전체 회차다 · 진행 중 행·실패 행은 세지 않는다
    await db.insert(jobRuns).values([
      { job: "recommend", startedAt: at(3), finishedAt: at(3), status: "ok" as const, summary: { picks: 5 } },
      { job: "recommend", startedAt: at(1), finishedAt: null, status: "ok" as const, summary: {} },
      { job: "recommend", startedAt: at(0.5), finishedAt: at(0.5), status: "failed" as const, summary: {} },
    ]);
    expect(await r.hasWork(ctx)).toBe(0);
    const later = createRecommendRunners({ s2Get: async () => null, s2Recommend: async () => [], now: () => new Date(NOW.getTime() + 4 * DAY) });
    expect(await later.hasWork(ctx)).toBe(1); // 3일 전 + 7일 ≤ 지금 + 4일(경계 포함)
    // poolRefreshed 0(풀을 다시 채우지 않은 회차 — 한도로 멈춤 등)은 7일 시계를 되돌리지 않는다
    await db.insert(jobRuns).values({ job: "recommend", startedAt: at(-3.5), finishedAt: at(-3.5), status: "ok" as const, summary: { poolRefreshed: 0 } });
    expect(await later.hasWork(ctx)).toBe(1);
  });

  it("첫 회차 — 관심 모델을 계산해 캐시하고, 풀을 채워(검색 포함) weekly 묶음을 만든다(같은 중심 2편 상한) · 물을 후보가 없으면 LLM 0회", async () => {
    const { db } = await world();
    const { r, rec, searched } = runners();
    const ctx = mkCtx(db, "recommend", { embed });
    const out = await r.runRound!(ctx);
    expect(out).toMatchObject({ status: "ok", unitCount: 1 });
    expect(out.counters).toMatchObject({
      candidates: 3, added: 3, embedded: 3, fetched: 3, s2Calls: 5, searchCalls: 1, picks: 2, slotFallbacks: 0, skippedUnconsumed: 0, profileRebuilt: 1,
      budgetHit: 0, poolRefreshed: 1, hintCalls: 0, llmClaude: 0,
    });
    expect(rec).toEqual(["SA"]); // 앵커 대표 논문
    expect(searched).toEqual(["Spatial"]); // 과제 중심(앵커 태스크) 이름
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

  // 검색 후보 둘(앵커 쪽 임베딩 — 가짜 embed가 [1,0,0]) — LLM 가점의 대상(원천 검색 ∧ 과제 축 ≥ 0.15).
  const SEARCH: S2CandidatePaper[] = [
    { s2Id: "Q1", title: "Binaural", abstract: "e2e", year: 2026, citationCount: 8, arxivId: null, firstAuthor: null },
    { s2Id: "Q2", title: "Other", abstract: "x", year: 2026, citationCount: 1, arxivId: null, firstAuthor: null },
  ];

  it("LLM 가점 — 과제 중심마다 한 번(정책 공급자 호출 — trackLlm 집계) · 답을 llm_hint에 · counters hintCalls·hinted·llmClaude", async () => {
    const { db } = await world();
    const { r } = runners(SEARCH);
    const llm = scriptedLlm(reply('[{"s2Id":"Q1","otherApproach":true,"approach":"서재는 A — 이 논문은 B"},{"s2Id":"Q2","otherApproach":false,"approach":"같다"}]'));
    const out = await r.runRound!(mkCtx(db, "recommend", { embed, callLlm: llm.fn }));
    expect(out).toMatchObject({ status: "ok", provider: "claude", model: "sonnet" });
    expect(out.counters).toMatchObject({ hintCalls: 1, hinted: 1, hintFailed: 0, llmClaude: 1, searched: 2 });
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].allowedTools).toBeUndefined(); // 웹 검색 없음
    expect(llm.kindsCalled).toEqual(["recommend-approach"]);
    // 종류별 기록(호출 종류 설계 §6) — 회차 하나가 한 단위: 다른 접근 후보 고르기 종류에 호출 1 · 단위 1
    expect(out.kinds).toEqual({ "recommend-approach": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } });
    const [q1] = await db.select().from(recommendationCandidates).where(eq(recommendationCandidates.s2Id, "Q1"));
    expect(q1.llmHint).toMatchObject({ otherApproach: true, approach: "서재는 A — 이 논문은 B", centroidId: expect.stringMatching(/^anchor:/) });
  });

  it("LLM 실패(호출 고장)는 가점 없이 묶음까지 간다 · 한도는 blocked(공급자·재설정 — 묶음 없음 · poolRefreshed 0)", async () => {
    const { db } = await world();
    const broken = await runners(SEARCH).r.runRound!(mkCtx(db, "recommend", { embed, callLlm: scriptedLlm(() => { throw new Error("CLI 고장"); }).fn }));
    expect(broken).toMatchObject({ status: "ok", lastError: expect.stringContaining("CLI 고장") });
    expect(broken.counters).toMatchObject({ hintCalls: 1, hintFailed: 1, picks: 2 });
    // 가점 없이 묶음까지 간 회차는 ok다 — 답이 없던 호출은 안 세고, 회차는 실패로 끝나지 않았다
    expect(broken.kinds).toEqual({ "recommend-approach": { calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } });

    const { db: db2 } = await world();
    const resetAt = new Date("2026-10-21T15:00:00Z");
    const blocked = await runners(SEARCH).r.runRound!(mkCtx(db2, "recommend", {
      embed, callLlm: scriptedLlm(() => { throw new LimitError("claude", resetAt, "usage limit"); }).fn,
    }));
    expect(blocked).toMatchObject({ status: "blocked", unitCount: 0, provider: "claude", resetAt });
    expect(blocked.kinds).toEqual({ "recommend-approach": { calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } }); // 한도는 실패가 아니다
    expect(blocked.counters).toMatchObject({ poolRefreshed: 0, added: 5 });
    expect(await batches(db2)).toHaveLength(0);
  });

  // 가점 답을 못 읽으면(parseHints null — 잡 요약의 hintFailed에 든다) 그 과제는 가점 없이 간다 — 다시 물을 칸이 없어 첫 답이 최종 답이다. 호출은 답이 왔으니 센다.
  it("LLM 가점 답을 못 읽으면 종류별 기록의 못 읽은 답으로 선다 — 회차는 ok(묶음까지 간다) · 호출은 답이 왔으니 센다", async () => {
    const { db } = await world();
    const out = await runners(SEARCH).r.runRound!(mkCtx(db, "recommend", { embed, callLlm: scriptedLlm(reply("가점을 못 고르겠습니다.")).fn }));
    expect(out).toMatchObject({ status: "ok", counters: { hintCalls: 1, hinted: 0, hintFailed: 1, llmClaude: 1 } });
    expect(out.kinds).toEqual({ "recommend-approach": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 1, ...noUsage() } });
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError)도 blocked(묶음 없음) — 한도가 아니라 blocker paused · 공급자·재설정 시각 칸 없음", async () => {
    const { db } = await world();
    const blocked = await runners(SEARCH).r.runRound!(mkCtx(db, "recommend", {
      embed, callLlm: scriptedLlm(() => { throw new ProviderPausedError("claude", new Date("2026-10-21T15:00:00Z"), "다른 접근 후보 고르기 — 쓸 공급자가 정지 중이다(claude ~… · 폴백 없음)"); }).fn,
    }));
    expect(blocked).toMatchObject({ status: "blocked", unitCount: 0, blocker: "paused", counters: { poolRefreshed: 0, added: 5 } });
    expect(blocked).not.toHaveProperty("provider");
    expect(blocked).not.toHaveProperty("resetAt");
    expect(await batches(db)).toHaveLength(0);
  });

  it("회차가 던지면 failed + 사유(러너는 던지지 않는다)", async () => {
    const { r } = runners();
    const ctx = mkCtx({}, "recommend", { embed });
    const out = await r.runRound!(ctx);
    expect(out.status).toBe("failed");
    expect(out.unitCount).toBe(0);
    expect(out.kinds ?? {}).toEqual({}); // LLM을 부르기 전에 던졌다 — 물은 종류가 없다
    expect(typeof out.error).toBe("string");
    expect(ctx.logs.some((l) => l.startsWith("실패 추천"))).toBe(true);
  });
});

/** 데몬이 회차 끝에 남기는 job_runs 행(이 테스트는 데몬 없이 러너만 돌린다 — 판정 재료를 손으로 적는다). */
async function recordRun(db: TestDb, startedAt: Date, counters: Record<string, number>) {
  await db.insert(jobRuns).values({ job: "recommend", startedAt, finishedAt: startedAt, status: "ok" as const, summary: counters });
}
const actAll = async (db: TestDb) => { await db.update(recommendations).set({ action: "dismissed", actedAt: NOW }); };

describe("recommend 트리거(2묶음 B — hasWork 데이터 조건)", () => {
  it("소비 — 최신 묶음을 다 처리하면 풀 재사용 회차(S2·검색·LLM 0) · 묶음 consumed · 주 2회 상한 · 같은 묶음에 두 번 안 돈다", async () => {
    const { db } = await world();
    const { r, rec, searched } = runners();
    const ctx = mkCtx(db, "recommend", { embed });
    const first = await r.runRound!(ctx);
    await recordRun(db, NOW, first.counters); // 전체 회차 — 7일 시계가 선다
    expect(await r.hasWork(ctx)).toBe(0); // 묶음이 처리 안 됐다
    await actAll(db);
    expect(await r.hasWork(ctx)).toBe(1);
    const [s2Before, searchBefore] = [rec.length, searched.length];
    const c1 = await r.runRound!(ctx);
    expect(c1.counters).toMatchObject({ consumedRound: 1, poolRefreshed: 0, s2Calls: 0, searchCalls: 0, hintCalls: 0, picks: 1 });
    expect([rec.length, searched.length]).toEqual([s2Before, searchBefore]);
    const [latest] = await batches(db);
    expect(latest.trigger).toBe("consumed");
    const shown = await db.select().from(recommendations).where(eq(recommendations.batchId, latest.id));
    expect(shown.map((x) => x.s2Id)).toEqual(["G3"]); // 무시한 G1·G2는 제외 갱신(syncExclusions)으로 빠진다
    expect(await r.hasWork(ctx)).toBe(0);
    await actAll(db);
    // 두 번째 소비 회차 — 뽑을 편이 0이라 묶음이 안 생긴다. 데몬이 남긴 시도 기록이 같은 묶음 위에 다시 도는 것을 막는다.
    const c2 = await r.runRound!(ctx);
    expect(c2.counters).toMatchObject({ consumedRound: 1, picks: 0 });
    await recordRun(db, new Date(NOW.getTime() + 3_600_000), c2.counters);
    expect(await r.hasWork(ctx)).toBe(0);
  });

  it("소비 상한 — 최근 7일 consumed 묶음이 2개면 다 처리해도 안 돈다", async () => {
    const { db } = await world();
    const { r } = runners();
    const ctx = mkCtx(db, "recommend", { embed });
    await recordRun(db, NOW, (await r.runRound!(ctx)).counters);
    const snap = { computedAt: NOW.toISOString(), centroids: [] };
    await db.insert(recommendationBatches).values([
      { trigger: "consumed", profile: snap, poolSize: 1, createdAt: new Date(NOW.getTime() - 2 * DAY) },
      { trigger: "consumed", profile: snap, poolSize: 1, createdAt: new Date(NOW.getTime() - DAY) },
    ]);
    await actAll(db);
    expect(await r.hasWork(ctx)).toBe(0);
  });

  it("새 주제 — 관심 캐시의 newTopics → 그 주제만 검색 1회 · 그 중심만으로 3편(topic · focus) · 주 1회", async () => {
    const { db } = await world();
    // 주제의 이유·검색 결과("Mem")는 축 2, 서재·빈틈은 축 0 — 앵커와 먼 새 주제
    const embed3 = async (t: string) => (t.includes("Mem") || t.includes("이유") ? [0, 0, 1] : [1, 0, 0]);
    const mem = (i: number): S2CandidatePaper => ({ s2Id: `M${i}`, title: `Mem ${i}`, abstract: "Mem abs", year: 2026, citationCount: i, arxivId: null, firstAuthor: `A${i}` });
    const { r, rec, searched } = runners([mem(1), mem(2), mem(3), mem(4)]);
    const ctx = mkCtx(db, "recommend", { embed: embed3 });
    await recordRun(db, NOW, (await r.runRound!(ctx)).counters); // 전체 회차(주제 없음 — 검색은 앵커 이름)
    await actAll(db);
    const [pb] = await db.select().from(papers).where(eq(papers.s2Id, "SB"));
    await db.insert(paperCaptures).values([1, 2, 3].map((i) => ({ paperId: pb.id, refRaw: `c${i}`, resolvedBy: "arxiv" as const, why: "이유", topic: "메모리", capturedAt: NOW })));
    await refreshInterestProfile(db, new Date(NOW.getTime() + 60_000), { embed: embed3 }); // 매일 스포트라이트 회차 말단이 하는 일
    const before = { rec: rec.length, searched: searched.length };
    expect(await r.hasWork(ctx)).toBe(1);
    const out = await r.runRound!(ctx);
    expect(out.counters).toMatchObject({ topicRound: 1, consumedRound: 0, poolRefreshed: 0, s2Calls: 1, searchCalls: 1, picks: 3, hintCalls: 0 });
    expect(rec.length).toBe(before.rec); // S2 추천·상세 0
    expect(searched.slice(before.searched)).toEqual(["메모리"]);
    const [latest] = await batches(db);
    expect(latest).toMatchObject({ trigger: "topic" });
    expect(latest.profile.focus).toBe("topic:메모리");
    const rows = await db.select().from(recommendations).where(eq(recommendations.batchId, latest.id)).orderBy(recommendations.position);
    expect(rows.map((x) => x.slot)).toEqual(["exploit", "exploit", "exploit"]);
    expect(rows.every((x) => x.components.centroidId === "topic:메모리")).toBe(true);
    // 주 1회 — 처리해도 7일 안 주제 회차가 있으면 주제 조건은 서지 않는다(남는 것은 소비 조건)
    await recordRun(db, new Date(NOW.getTime() + 3_600_000), out.counters);
    await actAll(db);
    const next = await r.runRound!(ctx);
    expect(next.counters).toMatchObject({ topicRound: 0, consumedRound: 1 });
  });
});
