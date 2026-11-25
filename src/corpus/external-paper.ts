/**
 * external(arXiv) 논문 한 편을 만들고 실물화를 큐잉한다 — **시드와 업로드 독의 공용 입구**(스펙 §3.2).
 *
 * seedCorpus가 하던 세 가지(arxiv_id 멱등 조회 → external/processing 행 삽입 → fetch_pdf 재큐잉
 * 가드)를 여기 한 벌로 옮겼다. 홈의 arXiv 입력이 같은 일을 다시 적으면 한쪽만 중복을 막거나
 * 한쪽만 잡을 넣는 어긋남이 생긴다 — 그리고 그 어긋남은 "논문이 추가됐는데 PDF가 영영 안 온다"는
 * 모양으로만 드러나 원인을 찾기 어렵다.
 *
 * 멱등 키는 `papers.arxiv_id`다(DB 유니크 제약은 없다 — 코퍼스는 entries 무결성 테스트가, 독은
 * 이 조회가 보증한다). **기존 행의 메타는 절대 덮지 않는다**: 재요청은 생성이 아니라 조회이고,
 * 덮어쓰기는 수집이 이미 채운 제목·서지를 사람이 붙여넣은 빈 값으로 지울 수 있다.
 * 코퍼스 메타 백필(corpus_axis 등)은 시드만의 관심사라 여기 두지 않고 seedCorpus에 남긴다.
 */
import { and, eq, inArray } from "drizzle-orm";
import { papers, ingestJobs, type EntryBy, type EntryVia } from "@/db/schema";
import type { Db } from "@/db/client";

export type ExternalPaperSeed = {
  arxivId: string;
  /** 입장 경로(papers.entry_via·entry_by — 0068) — **필수**: 호출처가 빠뜨리면 tsc가 막는다(공용 입구라 경로를 스스로 알 수 없다).
   *  새 행에만 적고, 같은 arxiv_id 행이 이미 있으면 덮지 않는다(들어온 경로는 처음 한 번의 사실이다). */
  entry: { via: EntryVia; by: EntryBy };
  /** 없으면 null — 수집(metadata 스텝)이 채운다. 독의 arXiv 경로는 제목을 모른 채 들어온다. */
  title?: string | null;
  publicationDate?: string | null;
  venue?: string | null;
  /** 입구가 이미 아는 S2 신원(대화 포착 — S2가 DOI·제목으로 알아본 논문의 arXiv 판). 있으면 서지 단계가 그 신원으로 묻는다(steps.ts metadata known —
   *  S2가 그 arXiv ID를 모르는 논문을 첫 쪽 제목 검색이 다른 논문에 붙이지 않게, EarDynamic 실사고). 새 행에만 적는다. */
  s2Id?: string | null;
  doi?: string | null;
};

export type ExternalPaperResult = {
  id: string;
  /** true면 새로 만들지 않았다(같은 arxiv_id 행이 이미 있었다) — 흡수가 아니라 **생성 안 함**이다. */
  existing: boolean;
  row: typeof papers.$inferSelect;
};

export async function createExternalPaper(db: Db, seed: ExternalPaperSeed): Promise<ExternalPaperResult> {
  const found = await db.select().from(papers).where(eq(papers.arxivId, seed.arxivId));
  let row: typeof papers.$inferSelect;
  let existing = false;
  if (found.length > 0) {
    row = found[0];
    existing = true;
  } else {
    const [inserted] = await db
      .insert(papers)
      .values({
        kind: "external",
        status: "processing", // fetch_pdf → extract → …가 채운다
        title: seed.title ?? null,
        publicationDate: seed.publicationDate ?? null,
        arxivId: seed.arxivId,
        venue: seed.venue ?? null,
        s2Id: seed.s2Id ?? null,
        doi: seed.doi ?? null,
        entryVia: seed.entry.via,
        entryBy: seed.entry.by,
      })
      .returning();
    row = inserted;
  }

  // 실물화 큐잉 — 구 seedMilestones 계승의 재큐잉 가드: pdfPath가 있으면 스킵, 진행 중
  // fetch_pdf/extract 잡이 있으면 스킵 → 부팅 루프·연타 모두 idempotent.
  if (!row.pdfPath) {
    const active = await db
      .select()
      .from(ingestJobs)
      .where(and(eq(ingestJobs.paperId, row.id), inArray(ingestJobs.status, ["pending", "running"])));
    if (!active.some((j) => j.step === "fetch_pdf" || j.step === "extract")) {
      await db.insert(ingestJobs).values({ paperId: row.id, step: "fetch_pdf" });
    }
  }

  return { id: row.id, existing, row };
}
