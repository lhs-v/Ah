import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { paperPdfFile } from "@/papers/pdf-file";

/**
 * 기존 논문(주로 이정표)에 사용자가 지정 업로드한 PDF를 붙인다.
 * 새 논문 레코드를 만들지 않고 pdfPath만 채워 extract부터 파이프라인을 태운다(중복 노드 방지).
 */
export async function attachPdfToPaper(
  db: Db,
  paperId: string,
  data: Uint8Array,
  storageDir: string,
): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  await fs.mkdir(storageDir, { recursive: true });
  const pdfPath = paperPdfFile(paperId, storageDir);
  await fs.writeFile(pdfPath, data);
  // status를 processing으로 되돌려 파이프라인 진행 상태를 반영(이정표는 seed 시 ready였음)
  await db.update(papers).set({ pdfPath, status: "processing" }).where(eq(papers.id, paperId));
  await db.insert(ingestJobs).values({ paperId, step: "extract" });
}
