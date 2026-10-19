/**
 * POST /api/capture/[id]/retry { arxivId } — 인박스 수집 복구의 대화 포착 카드 [포착 재시도](스펙 §4-3). route는 얇게, 검증·쓰기는
 * src/capture/actions.ts retryCapture.
 */
import { db } from "@/db/client";
import { CAPTURE_ARXIV_ERROR, retryCapture } from "@/capture/actions";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id);
  if (bad) return bad;
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: CAPTURE_ARXIV_ERROR }, { status: 400 });
  }
  const r = await retryCapture(db, id, body);
  return Response.json(r.body, { status: r.status });
}
