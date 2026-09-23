/**
 * judge 잡 러너 — needsLlm 인용의 Ollama 판정을 배치 잡으로(J5). 판정 의미는 tests/citations/llm-judge.test.ts가
 * 지키고 여기는: 대상 술어 SQL판(countJudgeCandidates = judgeBatch.candidates — 한 상수) · hasWork = 대기 수
 * (Ollama 미가동이면 0 — 매 판정 헛회차 방지 · 프로브는 60초 기억) · runRound = judgeBatch(시간당 상한만큼) ·
 * 상태 어휘(파싱 실패 섞임 partial·전부 failed) · counters는 전부 숫자 · ollama 도장.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, citations, citationMentions } from "@/db/schema";
import { JUDGE_MODEL, judgeBatch, countJudgeCandidates } from "@/citations/llm-judge";
import type { LlmProvider } from "@/llm/types";
import { createJudgeRunners, OLLAMA_PROBE_TTL_MS } from "@/jobs/runners/judge";
import { jobPolicy, mkCtx } from "./ctx-fixture";

// 실 Ollama 프로브 차단 — provider를 주입하지 않은 judgeBatch(미가동 회차 테스트)만 이 목을 본다(실 네트워크 0).
// hasWork 쪽 프로브는 createJudgeRunners({ available })로 따로 주입한다.
vi.mock("@/llm/ollama", async (orig) => ({
  ...(await orig<typeof import("@/llm/ollama")>()),
  ollamaAvailable: vi.fn(async () => false),
}));

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

type Seed = { status?: "auto" | "pending" | "approved" | "rejected"; signals?: Record<string, unknown> };

/** 인용 1건(쌍마다 논문 2편) — 기본은 회색지대(needsLlm=true·auto). */
async function seedCitation(i: number, over: Seed = {}) {
  const [a] = await db.insert(papers).values({ title: `Citing ${i}`, publicationDate: "2020-06" }).returning();
  const [b] = await db.insert(papers).values({ title: `Cited ${i}`, publicationDate: "2016-06" }).returning();
  await db.insert(citations).values({
    citingId: a.id, citedId: b.id, tier: "nominal", grade: 0, origin: "local", status: over.status ?? "auto",
    signals: over.signals ?? { needsLlm: true, intents: ["background"], mentionCount: 1, sections: ["related"] },
  });
  await db.insert(citationMentions).values({ citingId: a.id, citedId: b.id, ord: 0, sentence: "We follow prior work.", section: "related" });
}

async function seedGray(n: number) {
  for (let i = 0; i < n; i++) await seedCitation(i);
}

/** 답을 차례로 내주는 Ollama 목(마지막 답 반복). */
function scriptedProvider(...texts: string[]): LlmProvider {
  let n = 0;
  return async () => {
    const text = texts[Math.min(n, texts.length - 1)];
    n++;
    return { text, provider: "mock", model: "mock" };
  };
}

const LOAD = JSON.stringify({ tier: "load", confidence: 0.9 });

describe("대상 술어 SQL판", () => {
  it("countJudgeCandidates = judgeBatch.candidates — needsLlm은 JSON true만·llmJudged true 제외·사람 판정 제외", async () => {
    await seedCitation(0);                                                        // 대상
    await seedCitation(1, { status: "pending" });                                 // 대상(pending도 본다)
    await seedCitation(2, { signals: { needsLlm: "true" } });                     // 문자열 "true"는 아니다(JS === true와 같게)
    await seedCitation(3, { signals: { needsLlm: true, llmJudged: true } });      // 1회 판정 끝
    await seedCitation(4, { signals: { needsLlm: true, llmJudged: false } });     // 대상(false는 판정 안 함)
    await seedCitation(5, { status: "rejected" });                                // 사람 판정 존중
    await seedCitation(6, { signals: {} });                                       // 신호 없음
    expect(await countJudgeCandidates(db)).toBe(3);
    const r = await judgeBatch(db, 1, scriptedProvider(LOAD)); // 같은 술어로 뽑는다 — 대상 수가 같아야 한다
    expect(r.candidates).toBe(3);
    expect(r.applied).toBe(1);
    expect(await countJudgeCandidates(db)).toBe(2); // 판정 적용(llmJudged=true)은 대상에서 빠진다
  });
});

describe("judge 잡", () => {
  it("hasWork = needsLlm 대기 수 · Ollama 미가동이면 0 · 대기 0이면 프로브도 안 한다", async () => {
    const available = vi.fn(async () => true);
    const ctx = mkCtx(db, "judge");
    expect(await createJudgeRunners({ available }).hasWork(ctx)).toBe(0);
    expect(available).not.toHaveBeenCalled();
    await seedGray(2);
    expect(await createJudgeRunners({ available }).hasWork(ctx)).toBe(2);
    expect(await createJudgeRunners({ available: async () => false }).hasWork(ctx)).toBe(0);
  });

  it("Ollama 프로브는 OLLAMA_PROBE_TTL_MS 동안 기억한다(웹 표가 렌더마다 불러도 HTTP 1회)", async () => {
    await seedGray(1);
    let t = 1_000_000;
    const available = vi.fn(async () => false);
    const runners = createJudgeRunners({ available, now: () => t });
    const ctx = mkCtx(db, "judge");
    expect(await runners.hasWork(ctx)).toBe(0);
    t += OLLAMA_PROBE_TTL_MS - 1;
    expect(await runners.hasWork(ctx)).toBe(0);
    expect(available).toHaveBeenCalledTimes(1);
    available.mockResolvedValue(true);
    t += 1; // 기억 만료
    expect(await runners.hasWork(ctx)).toBe(1);
    expect(available).toHaveBeenCalledTimes(2);
  });

  it("runRound = judgeBatch(시간당 상한만큼) · unitCount=판정 수 · ollama 도장", async () => {
    await seedGray(2);
    const ctx = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 1 }) });
    const r = await createJudgeRunners({ available: async () => true, provider: scriptedProvider(LOAD) }).runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: { candidates: 2, judged: 1, applied: 1, promoted: 0, parseFailed: 0 },
      provider: "ollama", model: JUDGE_MODEL,
    });
    expect(await createJudgeRunners({ available: async () => true }).hasWork(ctx)).toBe(1);
  });

  it("회차 크기 = min(perHour, 링 잔여) — 링을 넘겨 판정하지 않는다 · 수동은 상한을 무시(perHour 그대로)(최종 리뷰 m2)", async () => {
    await seedGray(5);

    const ctx = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 4 }), rateRemaining: 2 });
    const r = await createJudgeRunners({ provider: scriptedProvider(LOAD) }).runRound!(ctx);
    expect(r).toMatchObject({ status: "ok", unitCount: 2, counters: { judged: 2 } });
    const manual = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 4 }), rateRemaining: 0, manual: true });
    expect(await createJudgeRunners({ provider: scriptedProvider(LOAD) }).runRound!(manual)).toMatchObject({ unitCount: 3 }); // 남은 3건 < perHour 4
  });

  it("파싱 실패가 섞이면 partial · 전부 파싱 실패면 failed", async () => {
    await seedGray(2);
    const ctx = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 2 }) });
    const mixed = await createJudgeRunners({ provider: scriptedProvider(LOAD, "not json") }).runRound!(ctx);
    expect(mixed).toMatchObject({ status: "partial", unitCount: 2, counters: { applied: 1, parseFailed: 1 } });
    const allBad = await createJudgeRunners({ provider: scriptedProvider("not json") }).runRound!(ctx);
    expect(allBad).toMatchObject({ status: "failed", unitCount: 1, counters: { parseFailed: 1 } });
  });

  it("counters는 전부 숫자 — Ollama 미가동 회차의 skipped도 1(요약이 boolean을 기대하지 않게) · 다음 hasWork는 0", async () => {
    await seedGray(1);
    // provider 미주입 → judgeBatch가 가동 프로브(파일 머리 vi.mock — 미가동)를 부른다
    const runners = createJudgeRunners({ available: async () => true });
    const ctx = mkCtx(db, "judge");
    const r = await runners.runRound!(ctx);
    expect(r).toEqual({ status: "ok", unitCount: 0, counters: { skipped: 1 }, provider: "ollama", model: JUDGE_MODEL });
    expect(Object.values(r.counters).every((v) => typeof v === "number")).toBe(true);
    expect(await runners.hasWork(ctx)).toBe(0); // 배치가 본 미가동을 기억 — 헛회차를 다시 고르지 않는다
  });
});
