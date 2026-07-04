import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export async function getPdfPath(db: Db, paperId: string): Promise<string | null> {
  const [paper] = await db
    .select({ pdfPath: papers.pdfPath })
    .from(papers)
    .where(eq(papers.id, paperId));
  return paper?.pdfPath ?? null;
}
