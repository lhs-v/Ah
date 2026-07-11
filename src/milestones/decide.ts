import { eq } from "drizzle-orm";
import { papers, milestoneProposals, ingestJobs, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import type { AddEvidence } from "./types";

/** 제안 확정 — 승인만이 isMilestone을 바꾼다 (스펙 §4.2). 거절은 기록만.
 * 크래시 시 반쪽 상태(효과는 적용됐는데 제안은 pending) 방지 — 전체를 한 트랜잭션으로. */
export async function decideProposal(db: Db, proposalId: string, decision: "approved" | "rejected"): Promise<void> {
  await db.transaction(async (tx) => {
    const [prop] = await tx.select().from(milestoneProposals).where(eq(milestoneProposals.id, proposalId));
    if (!prop) throw new Error(`제안 ${proposalId} 없음`);
    if (prop.status !== "pending") throw new Error(`이미 처리된 제안 (${prop.status})`);

    if (decision === "approved") {
      if (prop.action === "promote" || prop.action === "demote") {
        if (!prop.paperId) throw new Error("promote/demote 제안에 paperId가 없다");
        await tx.update(papers).set({ isMilestone: prop.action === "promote" }).where(eq(papers.id, prop.paperId));
      } else {
        // add: 시드와 같은 경로 — external insert + fetch_pdf. 승인 시점 중복이면 no-op (스펙 §7).
        const ev = prop.evidence as AddEvidence;
        const dup = await tx.select().from(papers).where(eq(papers.arxivId, ev.arxivId));
        if (dup.length === 0) {
          const [inserted] = await tx
            .insert(papers)
            .values({ kind: "external", status: "processing", title: ev.title, arxivId: ev.arxivId, publicationDate: String(ev.year) })
            .returning();
          await tx.insert(ingestJobs).values({ paperId: inserted.id, step: "fetch_pdf" });
        }
      }
    }

    await tx
      .update(milestoneProposals)
      .set({ status: decision, decidedAt: new Date() })
      .where(eq(milestoneProposals.id, proposalId));
    await tx.insert(activityLog).values({
      action: "milestone_decide",
      detail: `${prop.action} ${decision === "approved" ? "승인" : "거절"}: ${prop.llmReason.slice(0, 80)}`,
      paperId: prop.paperId,
    });
  });
}
