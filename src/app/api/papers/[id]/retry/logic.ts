/**
 * Fix 3: retryRouteLogic — retry 라우팅 결정 순수 로직 (테스트 가능 분리).
 *
 * 경로 결정:
 *   - status === "needs_review" → requeueNeedsReview (arxivId 재해소 경로)
 *   - 그 외 (failed 등, arxivId 바디 있어도 무관) → retryPaper (PDF 업로드 경로)
 *
 * Fix 전: `paper.status === "needs_review" || arxivId` — failed + arxivId 시 잘못된 경로.
 * Fix 후: `paper.status === "needs_review"` 만.
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import { retryPaper } from "@/ingest/retry";
import { requeueNeedsReview } from "@/ingest/requeue-review";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type RetryResult =
  | { ok: true }
  | { ok: false; status: 404 | 400; error: string };

export async function retryRouteLogic(
  db: Db,
  paperId: string,
  arxivId: string | undefined,
): Promise<RetryResult> {
  const [paper] = await db.select({ status: papers.status }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "논문 없음" };

  // needs_review만 메타 재해소 경로 (arxivId 바디 여부 무관)
  if (paper.status === "needs_review") {
    const ok = await requeueNeedsReview(db, paperId, arxivId).catch(() => false);
    if (!ok) return { ok: false, status: 404, error: "재큐잉할 논문이 없습니다" };
    return { ok: true };
  }

  // 그 외(failed 등): PDF 업로드 경로 — failed 잡 재시도.
  const ok = await retryPaper(db, paperId).catch(() => false);
  if (!ok) return { ok: false, status: 404, error: "재시도할 실패 잡이 없습니다" };
  return { ok: true };
}
