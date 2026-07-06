import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { papers, authors, paperAuthors, ingestJobs, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import { extractPdfText } from "./extract";
import { resolveMetadata } from "./resolve";
import { s2CitationContexts, type ReceptionItem } from "./semantic-scholar";
import type { PaperMeta } from "./semantic-scholar";
import { generateWiki } from "@/wiki/generate";

type StepDeps = {
  extractPdf: typeof extractPdfText;
  resolve: (firstPage: string) => Promise<PaperMeta | null>;
  citations: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
};

const RECEPTION_LIMIT = 30; // S2 무료 레이트리밋과 프롬프트 크기의 균형 (영향력 인용 우선 상위 N)

export function makeSteps(deps: StepDeps = { extractPdf: extractPdfText, resolve: resolveMetadata, citations: s2CitationContexts }) {
  return {
    async extract(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper?.pdfPath) throw new Error(`paper ${paperId} has no pdfPath`);
      const buf = await fs.readFile(paper.pdfPath);
      const { firstPage, fullText, pages } = await deps.extractPdf(new Uint8Array(buf));
      await db.update(papers).set({ firstPage, fullText, pages }).where(eq(papers.id, paperId));
      // Must remain the LAST statement of this step: retry safety depends on it.
      // If any statement ran after this enqueue and threw, a retry would enqueue a duplicate metadata job.
      await db.insert(ingestJobs).values({ paperId, step: "metadata" });
    },

    async metadata(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      const meta = await deps.resolve(paper.firstPage ?? "");
      if (!meta) {
        await db.update(papers).set({ status: "needs_review" }).where(eq(papers.id, paperId));
        return;
      }
      await db
        .update(papers)
        .set({
          status: "ready",
          title: meta.title,
          abstract: meta.abstract,
          venue: meta.venue,
          publicationDate: meta.publicationDate,
          arxivId: meta.arxivId,
          s2Id: meta.s2Id,
        })
        .where(eq(papers.id, paperId));
      for (const [i, a] of meta.authors.entries()) {
        const [author] = await db
          .insert(authors)
          .values({ name: a.name })
          .onConflictDoUpdate({ target: authors.name, set: { name: a.name } })
          .returning();
        await db
          .insert(paperAuthors)
          .values({
            paperId,
            authorId: author.id,
            position: i,
            affiliation: a.affiliation,
          })
          .onConflictDoNothing();
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 reception 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "reception" });
    },

    async reception(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      if (paper.s2Id) {
        const items = await deps.citations(paper.s2Id, RECEPTION_LIMIT);
        // 재실행 안전: 전량 교체
        await db.delete(paperReception).where(eq(paperReception.paperId, paperId));
        if (items.length > 0) {
          await db.insert(paperReception).values(items.map((i) => ({ ...i, paperId })));
        }
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 wiki 잡 중복 생성 방지
      // (여기서 크래시하면 재시도가 wiki 잡을 하나 더 만들 수 있다 — wiki는 idempotent라 둘 다 무해하게 완료됨)
      await db.insert(ingestJobs).values({ paperId, step: "wiki" });
    },

    async embed(_db: Db, _paperId: string) {
      // TODO(plan-4 Task 5): 임베딩 생성 및 저장 구현 예정
      // NOTE: 아직 파이프라인에서 enqueue되지 않음 — Task 5에서 metadata→embed→reception→graph→wiki로 재배선 예정
    },

    async graph(_db: Db, _paperId: string) {
      // TODO(plan-4 Task 5): 엣지 계산 및 저장 구현 예정 (rebuildEdgesForPaper)
      // NOTE: 아직 파이프라인에서 enqueue되지 않음 — Task 5에서 reception→graph로 연결 예정
    },

    async wiki(db: Db, paperId: string) {
      await generateWiki(db, paperId);
    },
  };
}

export const steps = makeSteps();
