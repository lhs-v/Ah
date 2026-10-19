/**
 * POST /api/capture/[id]/undo — 대화 포착 되돌리기(서재 소식 카드 [되돌리기])·무시(인박스 카드 [무시]) 한 입구(스펙 §4-6). 같은 행이
 * 논문에 이어져 있으면 되돌리기(원장 undone_at + map_status shelved), 아니면 무시(그 행 undone_at). 본체는 src/capture/actions.ts.
 */
import { db } from "@/db/client";
import { undoCapture } from "@/capture/actions";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id);
  if (bad) return bad;
  const r = await undoCapture(db, id);
  return Response.json(r.body, { status: r.status });
}
