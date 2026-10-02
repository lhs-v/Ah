import path from "node:path";
import { db } from "@/db/client";
import { attachPdfToPaper } from "@/ingest/attach-pdf";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "PDF 파일이 필요합니다" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const storageDir = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
  try {
    await attachPdfToPaper(db, id, data, storageDir);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 논문 부재만 404(오류 계약 — 감사 B6). 파일 쓰기 등 그 밖의 실패를 "없음"으로 보고하지 않는다.
    if (/^paper .+ not found$/.test(msg)) return Response.json({ error: "not_found", message: "논문 없음" }, { status: 404 });
    return Response.json({ error: msg }, { status: 500 });
  }
  return Response.json({ id }, { status: 200 });
}
