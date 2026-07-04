import fs from "node:fs/promises";
import { db } from "@/db/client";
import { getPdfPath } from "@/papers/pdf-file";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // 잘못된 uuid는 DB 에러 → null 취급
  const pdfPath = await getPdfPath(db, id).catch(() => null);
  if (!pdfPath) return new Response("not found", { status: 404 });
  let buf: Buffer;
  try {
    buf = await fs.readFile(pdfPath);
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
