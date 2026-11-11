import path from "node:path";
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

/** PDF 보관 폴더 — env STORAGE_DIR, 없으면 <프로젝트>/storage/pdfs(쓰는 쪽 ingest/steps.ts·api/papers와 같은 식). */
export function pdfStorageDir(): string {
  return process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
}

/**
 * 저장된 `papers.pdf_path`를 **이 기기에서 열 경로**로 바꾼다 — 디스크를 건드리는 자리(읽기·삭제)가 쓴다. 순수.
 *
 * 왜(2026-11-11 Mac 이관): pdf_path는 쓴 기기의 절대 경로다(`C:\Claude\Ah\storage\pdfs\<id>.pdf` — 360행 전부).
 * DB를 그대로 다른 OS로 옮기면 그 문자열은 POSIX에서 절대 경로가 아니라 열리지 않는다. 행을 일괄로 고치는 대신
 * 읽는 자리에서 푼다: Windows 드라이브·UNC 꼴이면 파일 이름만 떼어 이 기기의 보관 폴더 밑에서 찾는다(파일 이름이
 * 논문 id라 폴더가 달라도 한 파일을 가리킨다). 옛 행과 Mac에서 새로 쓴 행(`/Users/…`)이 한 DB에 섞여도 둘 다 열린다.
 *
 * win32에서는 저장된 값을 **그대로** 돌려준다(동작 불변). Windows 꼴이 아닌 값도 그대로다.
 */
export function localPdfPath(
  stored: string,
  o: { platform?: NodeJS.Platform; storageDir?: string } = {},
): string {
  if ((o.platform ?? process.platform) === "win32") return stored;
  if (!/^[A-Za-z]:[\\/]/.test(stored) && !stored.startsWith("\\\\")) return stored;
  return path.posix.join(o.storageDir ?? pdfStorageDir(), path.win32.basename(stored));
}
