import { db } from "@/db/client";
import { retryPaper } from "@/ingest/retry";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = await retryPaper(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "재시도할 실패 잡이 없습니다" }, { status: 404 });
  return Response.json({ ok: true });
}
