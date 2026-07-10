import { inArray, isNull, and, sql } from "drizzle-orm";
import { papers, wikiPages, wikiLinks, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";

/** 구 이정표 시드(kind='milestone')의 일회성 정리 (스펙 §3.6). idempotent — 부팅마다 호출해도 안전.
 * 1) PDF를 못 얻은 더미(pdfPath null) 삭제 — 스텁 위키·활동로그는 FK가 set null, 백링크(wiki_links)는 FK가 아예 없어 모두 명시 삭제,
 *    edges·ingest_jobs·paper_reception·embeddings·highlights는 cascade로 함께 삭제된다.
 * 2) 실물화된 나머지는 external로 강등 — 이정표 지위는 papers.isMilestone이 담당(승인된 제안만 부여).
 * kind 비교는 sql 리터럴 — Task 7에서 enum에서 'milestone'이 빠진 뒤에도 레거시 행을 다뤄야 한다. */
export async function cleanupLegacyMilestones(db: Db): Promise<void> {
  // 크래시 시 반쪽 상태(스텁 위키만 남는 등) 방지 — 전체를 한 트랜잭션으로.
  await db.transaction(async (tx) => {
    const dummies = await tx
      .select({ id: papers.id })
      .from(papers)
      .where(and(sql`${papers.kind} = 'milestone'`, isNull(papers.pdfPath)));
    if (dummies.length > 0) {
      const ids = dummies.map((p) => p.id);
      const pages = await tx
        .select({ slug: wikiPages.slug })
        .from(wikiPages)
        .where(inArray(wikiPages.paperId, ids));
      const slugs = pages.map((p) => p.slug);
      if (slugs.length > 0) {
        await tx.delete(wikiLinks).where(inArray(wikiLinks.fromSlug, slugs));
        await tx.delete(wikiLinks).where(inArray(wikiLinks.toSlug, slugs));
        await tx.delete(wikiPages).where(inArray(wikiPages.paperId, ids));
      }
      await tx.delete(activityLog).where(inArray(activityLog.paperId, ids));
      await tx.delete(papers).where(inArray(papers.id, ids));
    }
    await tx.execute(sql`update papers set kind = 'external' where kind = 'milestone'`);
  });
}
