/**
 * GET /api/papers/[id]/status — 업로드 독 폴링(§4). route는 얇게, 조회·단계 판정은 ./logic.ts.
 */
import { db } from "@/db/client";
import { loadPaperStatus } from "./logic";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await loadPaperStatus(db, id);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json(result.value);
}
