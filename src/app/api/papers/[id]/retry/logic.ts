/**
 * retryRouteLogic — retry 라우팅 결정(테스트 가능 분리).
 *
 * 경로 결정:
 *   - override ∧ arxivId → requeueMetadata(override:true) — **status 무관**(여정 §4.B "[다른 논문]":
 *     ready 논문의 제목 오매칭을 사람이 정정하는 경로라 ready에서 들어온다)
 *   - status === "needs_review" → requeueNeedsReview (arxivId 재해소 경로)
 *   - 그 외 (failed 등, arxivId 바디 있어도 무관) → retryPaper (PDF 업로드 경로)
 *
 * pdfPath가 없는 ready 논문은 메타 재해소로 풀리지 않는다(스텝을 다시 태워도 본문이 생기지 않는다) —
 * 그 조합의 출구는 PDF 업로드뿐이라 화면(T4 repair-card)이 [arXiv로 재해소]를 내보이지 않는다.
 * 여기서 갈래를 늘리지 않는 이유다(검사관 A §4-B① 판정 — 화면에서 막는다).
 *
 * Fix 3(2026-07) 이력: `paper.status === "needs_review" || arxivId`였던 술어를 status만으로 좁혔다 —
 * failed + arxivId가 잘못된 경로로 가던 버그. override는 그 술어를 되돌리는 것이 아니라 **명시 플래그**로
 * 여는 별도 문이다(바디에 arxivId가 있다는 사실만으로는 절대 재해소하지 않는다).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { retryPaper } from "@/ingest/retry";
import { requeueMetadata, requeueNeedsReview } from "@/ingest/requeue-review";

export type RetryResult =
  | { ok: true }
  | { ok: false; status: 404 | 400; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export const OVERRIDE_NEEDS_ARXIV_ERROR = "다른 논문으로 정정하려면 arXiv ID가 필요합니다";

export async function retryRouteLogic(
  db: Db,
  paperId: string,
  arxivId: string | undefined,
  opts?: { override?: boolean },
): Promise<RetryResult> {
  const [paper] = await db.select({ status: papers.status }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };

  // 여정 §4.B — 메타 확인 카드의 [다른 논문]. status와 무관하게 힌트 우선 재해소로 되돌린다.
  if (opts?.override) {
    if (!arxivId || !arxivId.trim()) return { ok: false, status: 400, error: OVERRIDE_NEEDS_ARXIV_ERROR };
    const ok = await requeueMetadata(db, paperId, arxivId, { override: true }).catch(() => false);
    if (!ok) return { ok: false, status: 404, error: "not_found", message: "재큐잉할 논문이 없습니다" };
    return { ok: true };
  }

  // needs_review만 메타 재해소 경로 (arxivId 바디 여부 무관)
  if (paper.status === "needs_review") {
    const ok = await requeueNeedsReview(db, paperId, arxivId).catch(() => false);
    if (!ok) return { ok: false, status: 404, error: "not_found", message: "재큐잉할 논문이 없습니다" };
    return { ok: true };
  }

  // 그 외(failed 등): PDF 업로드 경로 — failed 잡 재시도.
  const ok = await retryPaper(db, paperId).catch(() => false);
  if (!ok) return { ok: false, status: 404, error: "not_found", message: "재시도할 실패 잡이 없습니다" };
  return { ok: true };
}
