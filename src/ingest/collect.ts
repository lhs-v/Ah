import { eq, or, sql } from "drizzle-orm";
import { papers, ingestJobs, type EntryBy, type EntryVia } from "@/db/schema";
import type { Db } from "@/db/client";
import type { NoPdfReason } from "@/papers/no-pdf";
import { canCollect, pdfSourceOf } from "./collect-rule";

/** entry = 입장 경로(0068) — 없으면 인용 빈틈·그래프 "+ 수집"(gap_collect/user). 추천 묶음의 "+ 수집"은 recommend/user(2026-10-21 추천 스펙 §4),
 *  대화 포착이 S2로 알아본 arXiv 밖 논문은 chat_capture/agent(2026-11-25 — src/capture/capture.ts). */
export type CollectInput = {
  s2Id?: string | null; arxivId?: string | null; doi?: string | null; title?: string | null; openAccessPdfUrl?: string | null;
  entry?: { via: EntryVia; by: EntryBy };
};
/** noPdf = 새로 만든 논문이 처음부터 서지만 있는 논문이다(arXiv도 공개 PDF 주소도 없다 — 받아 볼 것이 없다). 공개 PDF 주소가 있으면 없다:
 *  받아 보기 전에는 모른다(fetch_pdf가 받지 못하면 그때 서지만 있는 논문이 된다). */
export type CollectResult = { result: "queued" | "exists" | "not_collectable"; paperId?: string; noPdf?: NoPdfReason };

/**
 * 수집 입구(§3.2 인용 따라 수집 · 2026-11-25부터 **arXiv에 없는 논문 전부의 입구**) — [+ 수집](인용 빈틈·그래프·참고문헌·추천)과 대화 포착(S2가 알아본 arXiv
 * 밖 논문)이 이 한 벌로 논문을 만든다(arXiv 논문의 입구는 corpus/external-paper.ts createExternalPaper — 포착·독·시드).
 *   중복   arxiv_id → s2_id → DOI(대소문자 무시 — 서재 DOI는 대소문자가 섞여 있다) 중 하나라도 같으면 그 논문(exists).
 *   거절   신원(arXiv · S2 id · DOI)도 공개 PDF 주소도 없으면 not_collectable(collect-rule canCollect — 제목만으로는 들이지 않는다).
 *   생성   external · processing · 제목 스텁(metadata 단계가 S2 신원으로 확정한다 — 제목 검색 없음) · 입장 경로.
 *          본문을 받을 곳(collect-rule pdfSourceOf)이 있으면 fetch_pdf를 큐잉한다(arXiv 정본 → S2 공개 PDF — §3.3 저작권: 그 밖의 경로 없음).
 *          없으면 **서지만 있는 논문**으로 만든다(no_pdf_reason no_open_pdf + 그 시각 — src/papers/no-pdf.ts) — 받아 볼 것이 없으니 fetch_pdf 없이
 *          metadata부터. 공개 PDF 주소가 PDF를 주지 않으면(거절·웹 페이지·없어짐) fetch_pdf가 같은 사실을 적는다.
 * now는 인자(테스트 결정성 — no_pdf_at).
 */
export async function collectPaper(db: Db, input: CollectInput, now: Date = new Date()): Promise<CollectResult> {
  const doi = input.doi?.trim() || null;
  const conds = [];
  if (input.arxivId) conds.push(eq(papers.arxivId, input.arxivId));
  if (input.s2Id) conds.push(eq(papers.s2Id, input.s2Id));
  if (doi) conds.push(sql`lower(${papers.doi}) = ${doi.toLowerCase()}`);
  if (conds.length) {
    const [dup] = await db.select({ id: papers.id }).from(papers).where(conds.length > 1 ? or(...conds) : conds[0]).limit(1);
    if (dup) return { result: "exists", paperId: dup.id };
  }
  if (!canCollect({ ...input, doi })) return { result: "not_collectable" };
  const noPdf: NoPdfReason | null = pdfSourceOf(input) === null ? "no_open_pdf" : null;
  const [row] = await db.insert(papers).values({
    kind: "external", status: "processing",
    title: input.title ?? null, arxivId: input.arxivId ?? null, s2Id: input.s2Id ?? null, doi,
    openAccessPdfUrl: input.openAccessPdfUrl ?? null,
    ...(noPdf ? { noPdfReason: noPdf, noPdfAt: now } : {}),
    // 입장 경로(0068) — 소비처: /api/papers/collect(사람이 누르는 [+ 수집] — collect-button·그래프 팝오버·별빛 띠 → gap_collect · 홈 추천 묶음·
    // /recommend → recommend)와 대화 포착(src/capture/capture.ts — chat_capture/agent).
    entryVia: input.entry?.via ?? "gap_collect", entryBy: input.entry?.by ?? "user",
  }).returning();
  // 받을 PDF가 없으면 서지부터(S2 신원으로 — 본문 없이도 서지·지도 자리가 선다). 사슬의 나머지(embed·reception·references·graph·cwc)는 metadata가 잇는다.
  await db.insert(ingestJobs).values({ paperId: row.id, step: noPdf ? "metadata" : "fetch_pdf" });
  return { result: "queued", paperId: row.id, ...(noPdf ? { noPdf } : {}) };
}
