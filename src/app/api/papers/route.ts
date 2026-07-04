import path from "node:path";
import { db } from "@/db/client";
import { createPaperFromUpload } from "@/ingest/upload";

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "PDF 파일이 필요합니다" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const storageDir = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
  const id = await createPaperFromUpload(db, data, storageDir);
  return Response.json({ id }, { status: 201 });
}
