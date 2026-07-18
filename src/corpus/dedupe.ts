import { eq, and, isNotNull, inArray, or } from "drizzle-orm";
import { papers, highlights, wikiPages, wikiLinks, milestoneProposals, activityLog, edges } from "@/db/schema";
import type { Db } from "@/db/client";
import { rebuildEdgesForPaper } from "@/graph/edges";

/** 패자의 자식을 승자로 이관하고 패자를 삭제한다 (그래프 2.0 선행 — 유령 쌍둥이 노드 제거).
 * 승자·패자 선정은 호출자 몫(테스트 용이성). highlights는 repoint(사용자 주석 보존),
 * 패자 위키 paper 페이지·링크는 삭제, pending 제안은 충돌 없으면 repoint,
 * edges·jobs·reception·references·embeddings는 papers cascade. 크래시 반쪽 방지 — 트랜잭션. */
export async function mergePaperPair(db: Db, winnerId: string, loserId: string): Promise<void> {
  if (winnerId === loserId) throw new Error("winner와 loser가 같다");
  let neighborIds: string[] = [];
  await db.transaction(async (tx) => {
    const [winner] = await tx.select().from(papers).where(eq(papers.id, winnerId));
    const [loser] = await tx.select().from(papers).where(eq(papers.id, loserId));
    if (!winner || !loser) throw new Error("병합 대상 논문 없음");

    // 패자의 엣지 이웃 수집 — cascade로 (X,loser) 엣지가 사라진 뒤 X 쪽 semantic top-K는
    // 스스로 회복되지 않으므로(wiki는 승자 rebuild가 복원, citation은 07-18 단일 원천화로
    // citations 직읽기 — 별도 복원 불요) 병합 후 이웃도 재계산한다.
    const loserEdges = await tx
      .select({ srcId: edges.srcId, dstId: edges.dstId })
      .from(edges)
      .where(or(eq(edges.srcId, loserId), eq(edges.dstId, loserId)));
    neighborIds = [
      ...new Set(loserEdges.map((e) => (e.srcId === loserId ? e.dstId : e.srcId))),
    ].filter((id) => id !== winnerId);

    // highlights: CASCADE FK이므로 loser 삭제 전에 반드시 repoint해 사용자 주석을 보존한다
    await tx.update(highlights).set({ paperId: winnerId }).where(eq(highlights.paperId, loserId));

    // 패자 paper 타입 위키 페이지와 그 링크를 명시 삭제 (wikiPages.paperId SET NULL이므로 cascade 안 됨)
    const loserPages = await tx
      .select({ slug: wikiPages.slug })
      .from(wikiPages)
      .where(and(eq(wikiPages.paperId, loserId), eq(wikiPages.type, "paper")));
    const slugs = loserPages.map((p) => p.slug);
    if (slugs.length > 0) {
      await tx.delete(wikiLinks).where(inArray(wikiLinks.fromSlug, slugs));
      // toSlug 일괄 삭제는 "paper 페이지 slug를 다른 페이지가 링크 대상으로 삼지 않는다"는 가정
      // (링크 대상은 관례상 개념·엔티티 slug) — 어긋나도 위키 재생성 시 자가치유.
      await tx.delete(wikiLinks).where(inArray(wikiLinks.toSlug, slugs));
      await tx.delete(wikiPages).where(and(eq(wikiPages.paperId, loserId), eq(wikiPages.type, "paper")));
    }

    // pending 제안: 승자에 같은 액션 pending이 없을 때만 repoint (pending 중복 방지 규칙 유지)
    const loserProps = await tx.select().from(milestoneProposals).where(eq(milestoneProposals.paperId, loserId));
    for (const p of loserProps) {
      if (p.status !== "pending") continue; // 비pending 이력은 cascade 정리
      const clash = await tx
        .select({ id: milestoneProposals.id })
        .from(milestoneProposals)
        .where(
          and(
            eq(milestoneProposals.paperId, winnerId),
            eq(milestoneProposals.action, p.action),
            eq(milestoneProposals.status, "pending"),
          ),
        );
      if (clash.length === 0) {
        await tx.update(milestoneProposals).set({ paperId: winnerId }).where(eq(milestoneProposals.id, p.id));
      }
    }

    // 승자 빈 필드 보강 — 패자가 가진 것만. 이정표 지위는 OR(한쪽이라도 이정표면 유지)
    await tx
      .update(papers)
      .set({
        pdfPath: winner.pdfPath ?? loser.pdfPath,
        fullText: winner.fullText ?? loser.fullText,
        firstPage: winner.firstPage ?? loser.firstPage,
        pages: winner.pages ?? loser.pages,
        abstract: winner.abstract ?? loser.abstract,
        s2Id: winner.s2Id ?? loser.s2Id,
        isMilestone: winner.isMilestone || loser.isMilestone,
      })
      .where(eq(papers.id, winnerId));

    // loser 삭제 — CASCADE가 edges·ingestJobs·reception·references·embeddings를 정리한다
    await tx.delete(papers).where(eq(papers.id, loserId));

    await tx.insert(activityLog).values({
      action: "graph_update",
      detail: `중복 병합: ${loser.title ?? loserId} → ${winner.title ?? winnerId}`,
      paperId: winnerId,
    });
  });
  await rebuildEdgesForPaper(db, winnerId);
  for (const id of neighborIds) await rebuildEdgesForPaper(db, id); // 이웃 semantic 복원
}

/** arxivId 중복 그룹 탐지 → 승자 규칙(corpusAxis > fullText > 연장자)으로 병합. 부팅 idempotent.
 * 재발 방지는 metadata 병합 승격(steps.ts, Task 2)이 담당 — 이 함수는 과거 유입분의 치유용. */
export async function dedupeByArxivId(db: Db): Promise<number> {
  const rows = await db.select().from(papers).where(isNotNull(papers.arxivId));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = groups.get(r.arxivId!) ?? [];
    arr.push(r);
    groups.set(r.arxivId!, arr);
  }
  let merged = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const score = (p: (typeof rows)[number]) => (p.corpusAxis ? 4 : 0) + (p.fullText ? 2 : 0);
    const sorted = [...group].sort((a, b) => score(b) - score(a) || a.createdAt.getTime() - b.createdAt.getTime());
    for (const loser of sorted.slice(1)) {
      await mergePaperPair(db, sorted[0].id, loser.id);
      merged++;
    }
  }
  if (merged > 0) console.log(`[dedupe] 중복 논문 ${merged}건 병합`);
  return merged;
}
