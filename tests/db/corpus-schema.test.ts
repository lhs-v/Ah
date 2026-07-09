import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, evaluationRuns } from "@/db/schema";

describe("0005 코퍼스·이정표 스키마", () => {
  it("papers에 isMilestone·fields·corpusAxis·corpusReason·org가 있고 기본값이 맞다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.isMilestone).toBe(false);
    expect(p.fields).toEqual([]);
    expect(p.corpusAxis).toBeNull();
    expect(p.corpusReason).toBeNull();
    expect(p.org).toBeNull();
  });

  it("papers에 코퍼스 메타를 저장한다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        title: "T",
        fields: ["LLM", "Alignment"],
        corpusAxis: "direction",
        corpusReason: "OpenAI 방향성",
        org: "OpenAI",
        isMilestone: true,
      })
      .returning();
    expect(p.fields).toEqual(["LLM", "Alignment"]);
    expect(p.corpusAxis).toBe("direction");
    expect(p.isMilestone).toBe(true);
  });

  it("milestone_proposals는 paperId 없이도(add 제안) 만들 수 있다", async () => {
    const db = await createTestDb();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({
        action: "add",
        llmReason: "DB에 없는 중요 논문",
        evidence: { arxivId: "2401.00001", title: "X", year: 2024 },
      })
      .returning();
    expect(prop.paperId).toBeNull();
    expect(prop.status).toBe("pending");
    expect(prop.decidedAt).toBeNull();
  });

  it("milestone_proposals는 논문 삭제 시 함께 지워진다 (cascade)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(milestoneProposals).values({
      paperId: p.id,
      action: "promote",
      llmReason: "r",
      evidence: { degree: 3, reception: 10, nodeCount: 20 },
    });
    const { eq } = await import("drizzle-orm");
    await db.delete(papers).where(eq(papers.id, p.id));
    const rest = await db.select().from(milestoneProposals);
    expect(rest).toHaveLength(0);
  });

  it("evaluation_runs 기본값: pending, stats {}", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(evaluationRuns).values({ trigger: "manual" }).returning();
    expect(run.status).toBe("pending");
    expect(run.stats).toEqual({});
    expect(run.finishedAt).toBeNull();
  });
});
