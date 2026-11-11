import { and, eq, inArray, or, sql } from "drizzle-orm";
import fs from "node:fs/promises";
import { papers, edges, citationMentions, wikiPages, wikiLinks, activityLog, classifyInbox, attentionCross } from "@/db/schema";
import type { Db } from "@/db/client";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { ensureCrossFor } from "@/insights/cross-attention";
import { localPdfPath } from "@/papers/pdf-file";

export type DeleteResult = { ok: true } | { ok: false; reason: "not_found" };

/**
 * 논문 완전 삭제 (07-19 근본 설계) — DB 파편 0 보장.
 *
 * papers 행 하나를 지우면 FK cascade가 17종 자식(highlights·embeddings·edges·citations·
 * mentions·reception·references·events·authors/tasks/methods 링크·attention_cross 등)을 자동 정리한다.
 * cascade가 못 닿는 5종만 명시 정리한다:
 *   ① wiki_pages(FK가 set null) ② wiki_links(FK 없음 — slug 문자열) ③ activity_log(set null 고아)
 *   ④ classify_inbox(paperId가 jsonb payload — FK 아님) ⑤ storage PDF 파일(디스크 — DB 무관)
 * 그리고 영속 캐시 2종은 커밋 후 재계산한다(매 렌더 직읽기가 아니라 스스로 회복 못 함):
 *   ⓐ 이웃의 semantic top-K 엣지(빈 슬롯을 다음 순위가 자동 승격 못 함) → rebuildEdgesForPaper(이웃)
 *   ⓑ 이 논문을 인용하던 Q의 attention_cross(stale ref'P:ord') → 캐시 무효화 후 ensureCrossFor(Q)
 * (citations·계보·reception·gaps 등은 매 렌더 직읽기라 cascade만으로 자동 치유 — 재계산 불요.)
 *
 * mergePaperPair 패턴(이웃 선수집 → 트랜잭션 삭제 → 커밋 후 이웃 재계산)을 재사용하되 병합 이관은 없다.
 * 멱등: 없는 id는 not_found(throw 안 함). PDF는 커밋 후 삭제(역순이면 "DB엔 있는데 파일 없는 좀비").
 */
export async function deletePaper(db: Db, id: string): Promise<DeleteResult> {
  let neighborIds: string[] = []; // semantic 이웃(top-K 복원)
  let crossCitingIds: string[] = []; // 이 논문을 cited로 인용하던 논문 Q(교차 캐시 무효화)
  let pdfPath: string | null = null;
  let title: string | null = null;
  let found = false;

  await db.transaction(async (tx) => {
    const [paper] = await tx.select({ id: papers.id, pdfPath: papers.pdfPath, title: papers.title }).from(papers).where(eq(papers.id, id));
    if (!paper) return; // 멱등 — 조용히 종료
    found = true;
    pdfPath = paper.pdfPath;
    title = paper.title;

    // 이웃 수집(cascade가 지우기 전에). edges 반대편 + 이 논문을 인용하던 citing.
    const myEdges = await tx.select({ srcId: edges.srcId, dstId: edges.dstId }).from(edges).where(or(eq(edges.srcId, id), eq(edges.dstId, id)));
    neighborIds = [...new Set(myEdges.map((e) => (e.srcId === id ? e.dstId : e.srcId)))].filter((n) => n !== id);
    const citers = await tx.selectDistinct({ citingId: citationMentions.citingId }).from(citationMentions).where(eq(citationMentions.citedId, id));
    crossCitingIds = citers.map((c) => c.citingId).filter((c) => c !== id);

    // ① wiki_links(FK 없음) → ② wiki_pages(set null) 순서. paper 타입 slug만 링크 수집(개념 링크 오삭제 방지).
    const paperSlugs = (await tx.select({ slug: wikiPages.slug }).from(wikiPages).where(and(eq(wikiPages.paperId, id), eq(wikiPages.type, "paper")))).map((r) => r.slug);
    if (paperSlugs.length > 0) {
      await tx.delete(wikiLinks).where(inArray(wikiLinks.fromSlug, paperSlugs));
      await tx.delete(wikiLinks).where(inArray(wikiLinks.toSlug, paperSlugs));
    }
    await tx.delete(wikiPages).where(eq(wikiPages.paperId, id)); // paperId가 이 논문이면 type 무관 삭제(모두 이 논문 소유)

    // ③ activity_log(set null 고아 방지) ④ classify_inbox(jsonb payload.paperId)
    await tx.delete(activityLog).where(eq(activityLog.paperId, id));
    // H-1 최종 리뷰 Issue 2: 인박스 행은 payload.paperId 참조(jsonb·FK 없음) — 누락 시 유령 제안
    // 잔존("파편 0" 계약). kind 목록으로 좁히지 않는다: 폐지된 구 카드(미분류 논문 등)의 잔존 행도
    // 이 논문 몫이면 같이 지워야 고아가 안 남고, payload.paperId를 쓰는 kind는 전부 논문 종속이다.
    await tx.delete(classifyInbox).where(sql`${classifyInbox.payload}->>'paperId' = ${id}`);

    // papers 삭제 → cascade 17종 자동 정리.
    await tx.delete(papers).where(eq(papers.id, id));

    // 감사 로그(paperId 생략 — 대상이 방금 사라짐).
    await tx.insert(activityLog).values({ action: "graph_update", detail: `논문 삭제: ${title ?? id}` });
  });

  if (!found) return { ok: false, reason: "not_found" };

  // 커밋 후: 이웃 semantic top-K 재계산(rebuildEdgesForPaper는 자체 트랜잭션을 열고 대상 부재 시 throw —
  // 반드시 커밋 후·살아있는 이웃에만).
  for (const nid of neighborIds) await rebuildEdgesForPaper(db, nid);

  // 커밋 후: 인용자 Q의 교차 캐시 무효화 + 재계산(신선도 게이트가 Q highlight 불변이면 스킵하므로 선삭제 필수).
  for (const qid of crossCitingIds) {
    await db.delete(attentionCross).where(eq(attentionCross.paperId, qid));
    await ensureCrossFor(db, qid);
  }

  // 커밋 후: PDF 파일 삭제(best-effort — ENOENT·경로 부재 무해 흡수).
  if (pdfPath) await fs.unlink(localPdfPath(pdfPath)).catch(() => {});

  return { ok: true };
}
