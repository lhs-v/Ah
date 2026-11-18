import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { paperPdfFile } from "@/papers/pdf-file";

export async function createPaperFromUpload(db: Db, data: Uint8Array, storageDir: string): Promise<string> {
  const id = randomUUID();
  await fs.mkdir(storageDir, { recursive: true });
  const pdfPath = paperPdfFile(id, storageDir);
  await fs.writeFile(pdfPath, data);
  // 입장 경로(0068) — 업로드 독의 PDF 갈래(POST /api/papers). kind는 기본값 uploaded.
  await db.insert(papers).values({ id, pdfPath, entryVia: "dock_pdf", entryBy: "user" });
  // PDF가 이미 손에 있으므로 fetch_pdf를 건너뛰고 extract부터 시작한다.
  // (fetch_pdf는 PDF 없이 arxivId만 있는 이정표를 실물화하는 전용 진입점 — src/ingest/steps.ts)
  await db.insert(ingestJobs).values({ paperId: id, step: "extract" });
  return id;
}
