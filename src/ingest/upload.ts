import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";

export async function createPaperFromUpload(db: Db, data: Uint8Array, storageDir: string): Promise<string> {
  const id = randomUUID();
  await fs.mkdir(storageDir, { recursive: true });
  const pdfPath = path.join(storageDir, `${id}.pdf`);
  await fs.writeFile(pdfPath, data);
  await db.insert(papers).values({ id, pdfPath });
  await db.insert(ingestJobs).values({ paperId: id, step: "extract" });
  return id;
}
