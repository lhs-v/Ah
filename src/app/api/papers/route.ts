/**
 * POST /api/papers (multipart) — PDF 한 편 업로드. 선택 필드 `whyNote`(브리프 §5a)는 업로드 독의
 * 묶음 한 칸에서 온다: 파일마다 순차로 이 라우트를 부르므로 묶음의 같은 문장이 각 논문에 붙는다.
 * 생성 **직후** 저장한다(createPaperFromUpload는 id만 돌려주는 시드 경로라 그대로 두고, 사람
 * 소유 텍스트는 이 어댑터가 얹는다 — 정규화 규칙은 corpus/why-note.ts 한 벌).
 */
import path from "node:path";
import { db } from "@/db/client";
import { createPaperFromUpload } from "@/ingest/upload";
import { normalizeWhyNote, setWhyNote } from "@/corpus/why-note";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "PDF 파일이 필요합니다" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const storageDir = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
  const id = await createPaperFromUpload(db, data, storageDir);
  const whyNote = normalizeWhyNote(form.get("whyNote"));
  if (whyNote !== null) await setWhyNote(db, id, whyNote);
  return Response.json({ id }, { status: 201 });
}
