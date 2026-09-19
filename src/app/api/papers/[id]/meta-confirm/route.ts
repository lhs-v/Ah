/**
 * POST /api/papers/[id]/meta-confirm — 도착 확인 카드 [맞음](여정 §4.B). route는 얇게, 검증·쓰기는
 * ./logic.ts(authors/[id]/refresh/route.ts와 같은 두께). 본문 없음.
 */
import { db } from "@/db/client";
import { confirmPaperMeta } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await confirmPaperMeta(db, id);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
