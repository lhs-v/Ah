import { updateWhyNote } from "./logic";
import { db } from "@/db/client";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/papers/[id]/why  { whyNote }  (null = 지움)
 *   "왜 보는가" 한 줄 편집(브리프 §5c). 판단·쓰기는 ./logic.ts, 여기는 형 변환만.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as unknown;

  const result = await updateWhyNote(db, id, body);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true, whyNote: result.whyNote });
}
