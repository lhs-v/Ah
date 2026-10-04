/**
 * POST /api/papers/[id]/meta-confirm 본체 — 여정 §4.B [맞음]·§10.
 *
 * "확인"은 meta_confirmed_at 한 칸이다(§3.2). 대상은 **제목 검색으로 붙은 메타만**(§0 D3 — arXiv ID
 * 직행은 물어볼 것이 없고, manual은 사람이 이미 출처라 metadata 스텝이 확인 시각을 같이 쓴다).
 *
 * 검증 순서(authors/[id]/refresh/logic.ts 관례): 존재(404) → 이미 확인(409) → 대상 아님(409).
 * 마지막 거름망이 중요한 안전장치를 겸한다: `meta_source='manual' ∧ meta_confirmed_at IS NULL`은
 * override 재해소 **대기 래치**다(requeue-review.ts). 이 API가 그걸 확인 처리해 버리면 다음 metadata
 * 스텝이 힌트 우선을 잃는다 — `title_match`만 통과시켜 래치를 지킨다.
 *
 * 쓰기는 가드 UPDATE(`… ∧ meta_confirmed_at IS NULL`)로 — 카드를 두 탭에서 동시에 누른 경우
 * 읽고-쓰기 사이의 경합을 0행 → 409로 닫는다(§4 공통 "이미 처리된 행은 409").
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type MetaConfirmResult =
  | { ok: true }
  | { ok: false; status: 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export const META_ALREADY_CONFIRMED_ERROR = "이미 확인된 메타입니다";
export const META_NOT_CONFIRMABLE_ERROR = "확인 대상이 아닙니다 — 제목 검색으로 붙은 메타만 확인합니다";

export async function confirmPaperMeta(db: Db, paperId: string): Promise<MetaConfirmResult> {
  const [paper] = await db
    .select({ metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  if (paper.metaConfirmedAt !== null) {
    return { ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR };
  }
  if (paper.metaSource !== "title_match") {
    return { ok: false, status: 409, error: META_NOT_CONFIRMABLE_ERROR };
  }

  const updated = await db
    .update(papers)
    .set({ metaConfirmedAt: new Date() })
    .where(and(eq(papers.id, paperId), isNull(papers.metaConfirmedAt)))
    .returning({ id: papers.id });
  if (updated.length === 0) return { ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR };
  return { ok: true };
}

export const META_NOT_CONFIRMED_ERROR = "확인되지 않은 메타입니다 — 되돌릴 것이 없습니다";

/**
 * [맞음] 되돌리기({ undo: true } — 2026-10-04 인박스 스펙 §2 repair 행 "맞음 → 되돌림(확인 시각 비움)").
 * 확인 시각을 비우면 논문은 다시 메타 확인 카드로 선다(getJourneyStage).
 *
 * 대상은 **title_match 행만**이다 — 확인과 같은 거름망. `manual`의 확인 시각은 metadata 스텝이 쓴 것이고, 그것을 비우면
 * override 재해소 대기 래치(manual ∧ 미확인)를 **만들어** 버린다(위 머리 주석). arxiv_id 경로는 처음부터 묻지 않았다.
 * 순서: 존재(404) → 대상 아님(409) → 미확인(409) → 가드 UPDATE(`… ∧ meta_confirmed_at IS NOT NULL`, 0행 → 409).
 */
export async function unconfirmPaperMeta(db: Db, paperId: string): Promise<MetaConfirmResult> {
  const [paper] = await db
    .select({ metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  if (paper.metaSource !== "title_match") return { ok: false, status: 409, error: META_NOT_CONFIRMABLE_ERROR };
  if (paper.metaConfirmedAt === null) return { ok: false, status: 409, error: META_NOT_CONFIRMED_ERROR };

  const updated = await db
    .update(papers)
    .set({ metaConfirmedAt: null })
    .where(and(eq(papers.id, paperId), eq(papers.metaSource, "title_match"), isNotNull(papers.metaConfirmedAt)))
    .returning({ id: papers.id });
  if (updated.length === 0) return { ok: false, status: 409, error: META_NOT_CONFIRMED_ERROR };
  return { ok: true };
}
