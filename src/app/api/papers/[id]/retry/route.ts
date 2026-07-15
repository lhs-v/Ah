import { retryRouteLogic } from "./logic";
import { db } from "@/db/client";

/**
 * POST /api/papers/[id]/retry  { arxivId? }
 *  - needs_review 논문: requeueNeedsReview — arxivId 저장 후 metadata 재큐잉(중복 방지).
 *  - 그 외(failed 등): retryPaper — failed 잡 재시도 (arxivId 바디가 있어도 이 경로).
 *
 * Fix 3: arxivId 재해소 경로를 status==="needs_review"로 한정.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { arxivId?: string } | null;
  const arxivId = typeof body?.arxivId === "string" ? body.arxivId : undefined;

  const result = await retryRouteLogic(db, id, arxivId);
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return Response.json({ ok: true });
}
