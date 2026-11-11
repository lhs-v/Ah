import fs from "node:fs/promises";
import { db } from "@/db/client";
import { getPdfPath, localPdfPath } from "@/papers/pdf-file";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  // 잘못된 uuid는 DB 에러 → null 취급
  const pdfPath = await getPdfPath(db, id).catch(() => null);
  if (!pdfPath) return new Response("not found", { status: 404 });
  let buf: Buffer;
  try {
    buf = await fs.readFile(localPdfPath(pdfPath)); // 다른 OS에서 쓴 경로면 이 기기 보관 폴더에서 찾는다
  } catch {
    return new Response("pdf file missing", { status: 404 });
  }
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/pdf",
      "cache-control": "private, max-age=3600",
    },
  });
}
