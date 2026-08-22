import { eq, and, inArray } from "drizzle-orm";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { CORPUS } from "./entries";

/** 코퍼스를 external 논문으로 시드하고 fetch_pdf로 실물화한다 (스펙 §3.4).
 * arxivId로 idempotent. 스텁 위키 페이지는 만들지 않는다(07-13 위키 동결 — wiki 스텝 자체도
 * 08-22 S-Task B2로 제거돼 파이프라인은 위키를 생성하지 않는다). */
export async function seedCorpus(db: Db): Promise<void> {
  for (const c of CORPUS) {
    // arxivId 유니크는 DB 제약이 아니라 entries 무결성 테스트가 보증 — 중복 행이 생기면 existing[0]은 임의 선택이다.
    const existing = await db.select().from(papers).where(eq(papers.arxivId, c.arxivId));
    let paperRow: typeof papers.$inferSelect;
    if (existing.length > 0) {
      paperRow = existing[0];
      // 재수록(구 이정표 실물화분): 코퍼스 메타가 비어 있으면 백필. 상태·본문은 건드리지 않는다.
      // corpusAxis null = 미백필 센티널. 한 번 채워진 뒤 entries.ts를 수정해도 재동기화하지 않는다(선정 근거는 시드 시점 고정).
      if (paperRow.corpusAxis === null) {
        await db
          .update(papers)
          .set({ fields: c.fields, corpusAxis: c.axis, corpusReason: c.reason, org: c.org ?? null })
          .where(eq(papers.id, paperRow.id));
      }
    } else {
      const [inserted] = await db
        .insert(papers)
        .values({
          kind: "external",
          status: "processing", // fetch_pdf → extract → …가 채운다
          title: c.title,
          publicationDate: c.publicationDate,
          arxivId: c.arxivId,
          venue: c.venue,
          fields: c.fields,
          corpusAxis: c.axis,
          corpusReason: c.reason,
          org: c.org ?? null,
        })
        .returning();
      paperRow = inserted;
    }
    // 실물화 큐잉 — 구 seedMilestones(현재 삭제됨)의 재큐잉 가드 방식 계승: pdfPath 있으면 스킵,
    // 진행 중(fetch_pdf/extract) 잡이 있으면 스킵 → 재부팅 idempotent.
    // paperRow는 위에서 찾거나 방금 insert한 행 그대로 — 재조회 불필요(단일 프로세스 부팅 루프).
    if (!paperRow.pdfPath) {
      const active = await db
        .select()
        .from(ingestJobs)
        .where(and(eq(ingestJobs.paperId, paperRow.id), inArray(ingestJobs.status, ["pending", "running"])));
      const hasActiveFetchOrExtract = active.some((j) => j.step === "fetch_pdf" || j.step === "extract");
      if (!hasActiveFetchOrExtract) {
        await db.insert(ingestJobs).values({ paperId: paperRow.id, step: "fetch_pdf" });
      }
    }
  }
}
