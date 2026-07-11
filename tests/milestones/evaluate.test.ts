import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, evaluationRuns, activityLog, paperReception } from "@/db/schema";
import { maybeRunEvaluation, resetStaleEvaluationRuns } from "@/milestones/evaluate";
import type { LlmProvider } from "@/llm/types";

const providerReturning = (obj: unknown): LlmProvider => async () => ({
  text: JSON.stringify(obj), provider: "mock", model: "mock",
});
const noAdds = providerReturning({ decisions: [] });

async function seedReady(db: Awaited<ReturnType<typeof createTestDb>>, n: number) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({ title: `P${i}`, status: "ready", publicationDate: "2020-01" }).returning();
    rows.push(p);
  }
  return rows;
}

describe("maybeRunEvaluation — 트리거", () => {
  it("ready가 기준 대비 +5 미만이면 실행하지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 4);
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
    expect(await db.select().from(evaluationRuns)).toHaveLength(0);
  });

  it("ready +5면 auto 런을 만들어 실행하고 stats.readyCount를 기록한다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.trigger).toBe("auto");
    expect(run.status).toBe("done");
    expect((run.stats as { readyCount: number }).readyCount).toBe(5);
    expect(run.finishedAt).not.toBeNull();
  });

  it("마지막 done 런의 readyCount가 기준선이 된다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    await maybeRunEvaluation(db, { provider: noAdds }); // 기준선 5
    await seedReady(db, 4); // ready 9 → +4 < 5
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
    await seedReady(db, 1); // ready 10 → +5
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
  });

  it("pending 수동 런이 있으면 조건 무관하게 실행한다", async () => {
    const db = await createTestDb();
    await seedReady(db, 1);
    await db.insert(evaluationRuns).values({ trigger: "manual" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("done");
  });

  it("running 런이 있으면 새로 실행하지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 10);
    await db.insert(evaluationRuns).values({ trigger: "manual", status: "running" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
  });

  it("인제스트 잡이 남아 있으면 auto 런을 만들지 않는다 (수동 런은 실행)", async () => {
    const db = await createTestDb();
    const rows = await seedReady(db, 5);
    const { ingestJobs } = await import("@/db/schema");
    await db.insert(ingestJobs).values({ paperId: rows[0].id, step: "wiki", status: "pending" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false); // auto 차단
    await db.insert(evaluationRuns).values({ trigger: "manual" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true); // 수동은 우회
  });
});

describe("runEvaluation — 제안 생성", () => {
  it("promote 판정이 evidence 스냅숏과 함께 pending 제안이 된다", async () => {
    const db = await createTestDb();
    const rows = await seedReady(db, 5);
    const target = rows[0];
    await db.insert(paperReception).values({ paperId: target.id, source: "s2_context", text: "c" });
    const provider = providerReturning({
      decisions: [{ action: "promote", ref: 1, reason: "현대 LLM의 토대" }],
    });
    await maybeRunEvaluation(db, { provider });
    const [prop] = await db.select().from(milestoneProposals);
    expect(prop).toMatchObject({ paperId: target.id, action: "promote", status: "pending", llmReason: "현대 LLM의 토대" });
    expect(prop.evidence).toMatchObject({ degree: 0, reception: 1, nodeCount: 5 });
    const logs = await db.select().from(activityLog).where(eq(activityLog.action, "milestone_propose"));
    expect(logs).toHaveLength(1);
  });

  it("add 판정은 arXiv 실재+제목 대조를 통과해야 제안이 된다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    const provider = providerReturning({
      decisions: [
        { action: "add", arxivId: "1409.0473", title: "Neural Machine Translation by Jointly Learning to Align and Translate", reason: "어텐션 원조" },
        { action: "add", arxivId: "2401.99999", title: "Ghost Paper", reason: "환각" },
      ],
    });
    const fetchArxivMeta = async (id: string) =>
      id === "1409.0473"
        ? { title: "Neural Machine Translation by Jointly Learning to Align and Translate", year: 2014 }
        : null;
    await maybeRunEvaluation(db, { provider, fetchArxivMeta });
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].action).toBe("add");
    expect(props[0].paperId).toBeNull();
    expect(props[0].evidence).toMatchObject({ arxivId: "1409.0473", year: 2014 });
  });

  it("이미 DB에 있는 arxivId의 add는 만들지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 4);
    await db.insert(papers).values({ title: "Existing", status: "ready", arxivId: "1409.0473" });
    const provider = providerReturning({
      decisions: [{ action: "add", arxivId: "1409.0473", title: "Existing", reason: "중복" }],
    });
    const fetchArxivMeta = async () => ({ title: "Existing", year: 2014 });
    await maybeRunEvaluation(db, { provider, fetchArxivMeta });
    expect(await db.select().from(milestoneProposals)).toHaveLength(0);
  });

  it("거절된 add의 arxivId는 다시 제안하지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    await db.insert(milestoneProposals).values({
      action: "add", status: "rejected", llmReason: "이전 거절",
      evidence: { arxivId: "1409.0473", title: "NMT", year: 2014 }, decidedAt: new Date(),
    });
    const provider = providerReturning({
      decisions: [{ action: "add", arxivId: "1409.0473", title: "NMT", reason: "재시도" }],
    });
    const fetchArxivMeta = async () => ({ title: "NMT", year: 2014 });
    await maybeRunEvaluation(db, { provider, fetchArxivMeta });
    const adds = (await db.select().from(milestoneProposals)).filter((p) => p.status === "pending");
    expect(adds).toHaveLength(0);
  });

  it("LLM이 2회 연속 불량 출력이면 런이 failed가 되고 ingest는 영향 없다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    const badProvider: LlmProvider = async () => ({ text: "JSON 아님", provider: "mock", model: "mock" });
    expect(await maybeRunEvaluation(db, { provider: badProvider })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("failed");
    expect(await db.select().from(milestoneProposals)).toHaveLength(0);
  });
});

describe("resetStaleEvaluationRuns", () => {
  it("부팅 시 running 런은 크래시 잔재 — failed로 정리한다", async () => {
    const db = await createTestDb();
    await db.insert(evaluationRuns).values({ trigger: "auto", status: "running" });
    await resetStaleEvaluationRuns(db);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("failed");
  });
});
