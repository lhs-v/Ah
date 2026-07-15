import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { retryPaper } from "@/ingest/retry";
import { requeueNeedsReview } from "@/ingest/requeue-review";

/**
 * POST /api/papers/[id]/retry  { arxivId? }
 *  - needs_review 논문(또는 arxivId 지정): requeueNeedsReview — arxivId 저장 후 metadata 재큐잉(중복 방지).
 *  - 그 외(failed 등): retryPaper — failed 잡 재시도.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { arxivId?: string } | null;
  const arxivId = typeof body?.arxivId === "string" ? body.arxivId : undefined;

  const [paper] = await db.select({ status: papers.status }).from(papers).where(eq(papers.id, id));
  if (!paper) return Response.json({ error: "논문 없음" }, { status: 404 });

  // needs_review이거나 arxivId 수동 지정 → 메타 재해소 경로.
  if (paper.status === "needs_review" || arxivId) {
    const ok = await requeueNeedsReview(db, id, arxivId).catch(() => false);
    if (!ok) return Response.json({ error: "재큐잉할 논문이 없습니다" }, { status: 404 });
    return Response.json({ ok: true });
  }

  // 그 외: failed 잡 재시도.
  const ok = await retryPaper(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "재시도할 실패 잡이 없습니다" }, { status: 404 });
  return Response.json({ ok: true });
}
