import { retryRouteLogic } from "./logic";
import { db } from "@/db/client";
import { parseIdParam } from "@/lib/uuid";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

/**
 * POST /api/papers/[id]/retry  { arxivId?, override? }   (여정 §10 API 표)
 *  - override:true ∧ arxivId: status 무관 — 사람이 준 arXiv ID를 **먼저** 써서 재해소(§4.B [다른 논문]).
 *  - needs_review 논문: requeueNeedsReview — arxivId 저장 후 metadata 재큐잉(중복 방지).
 *  - 그 외(failed 등): retryPaper — failed 잡 재시도 (arxivId 바디가 있어도 이 경로).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const body = (await req.json().catch(() => null)) as { arxivId?: string; override?: boolean } | null;
  const arxivId = typeof body?.arxivId === "string" ? body.arxivId : undefined;
  const override = body?.override === true;

  const result = await retryRouteLogic(db, id, arxivId, { override });
  if (!result.ok) {
    return Response.json(errorBody(result), { status: result.status });
  }
  return Response.json({ ok: true });
}
