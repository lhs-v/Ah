import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, ingestJobs, activityLog } from "@/db/schema";
import { decideProposal } from "@/milestones/decide";

describe("decideProposal", () => {
  it("promote 승인 → isMilestone true + decidedAt + activity_log", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", status: "ready" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "허브", evidence: { degree: 5, reception: 9, nodeCount: 20 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(true);
    const [propAfter] = await db.select().from(milestoneProposals);
    expect(propAfter.status).toBe("approved");
    expect(propAfter.decidedAt).not.toBeNull();
    expect(await db.select().from(activityLog).where(eq(activityLog.action, "milestone_decide"))).toHaveLength(1);
  });

  it("demote 승인 → isMilestone false", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", status: "ready", isMilestone: true }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "demote", llmReason: "신호 하락", evidence: { degree: 0, reception: 0, nodeCount: 20 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(false);
  });

  it("add 승인 → external 논문 insert + fetch_pdf 큐잉 (시드와 같은 경로)", async () => {
    const db = await createTestDb();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ action: "add", llmReason: "누락 논문", evidence: { arxivId: "1409.0473", title: "NMT by Jointly Learning", year: 2014 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [paper] = await db.select().from(papers);
    expect(paper).toMatchObject({ kind: "external", status: "processing", arxivId: "1409.0473", isMilestone: false });
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].paperId).toBe(paper.id);
  });

  it("add 승인 시 같은 arxivId가 이미 생겼으면 insert 없이 상태만 바꾼다 (경쟁 방어, 스펙 §7)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Already", arxivId: "1409.0473" });
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ action: "add", llmReason: "누락", evidence: { arxivId: "1409.0473", title: "Already", year: 2014 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    expect(await db.select().from(papers)).toHaveLength(1);
    expect(await db.select().from(ingestJobs)).toHaveLength(0);
    const [after] = await db.select().from(milestoneProposals);
    expect(after.status).toBe("approved");
  });

  it("거절은 기록만 남기고 논문을 건드리지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "x", evidence: { degree: 1, reception: 1, nodeCount: 2 } })
      .returning();
    await decideProposal(db, prop.id, "rejected");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(false);
    const [propAfter] = await db.select().from(milestoneProposals);
    expect(propAfter.status).toBe("rejected");
  });

  it("pending이 아닌 제안 처리와 없는 제안은 throw한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "x", evidence: {}, status: "approved" })
      .returning();
    await expect(decideProposal(db, prop.id, "approved")).rejects.toThrow();
    await expect(decideProposal(db, "00000000-0000-0000-0000-000000000000", "approved")).rejects.toThrow();
  });

  it("거절은 이미 이정표인 논문의 지위도 건드리지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", isMilestone: true }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "demote", llmReason: "x", evidence: { degree: 0, reception: 0, nodeCount: 2 } })
      .returning();
    await decideProposal(db, prop.id, "rejected");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(true); // 거절 → 유지
  });

  it("add 결정 로그의 paperId는 null이다 (승인 전 논문이 없으므로)", async () => {
    const db = await createTestDb();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ action: "add", llmReason: "누락", evidence: { arxivId: "1409.0473", title: "NMT", year: 2014 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [log] = await db.select().from(activityLog).where(eq(activityLog.action, "milestone_decide"));
    expect(log.paperId).toBeNull();
  });
});
