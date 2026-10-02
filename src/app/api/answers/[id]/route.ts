import { db } from "@/db/client";
import { deleteAnswer } from "@/highlights/service";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const ok = await deleteAnswer(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not_found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
