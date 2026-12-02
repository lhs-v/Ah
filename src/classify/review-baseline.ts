/**
 * "새 논문이 붙었나"의 한 자리(2026-11-27 — 사용자 "추천대로 1번으로 해줘 … 기관 관련해서도 동일하게 개선해줘" · "파편화하지 않게").
 * 엔티티별 마지막 LLM 검토가 본 논문 집합(entity_revisions.reviewedPaperIds)과 지금 재료의 차집합이 곧 "그 뒤 새로 붙은 논문"이다.
 * 읽는 곳:
 *   - 개념·분야·벤치마크 절 보강 대상(enrich-targets.ts — 재료 = 링크 ∧ 노트)
 *   - 저자·기관 "내 서재에서" 다시 쓰기(검증기 library 회차 — 재료 = 서재 논문)
 *   - 저자·기관 페이지 머리의 "언제 기준" 줄(같은 차집합의 수)
 * 시각(timestamp)이 아니라 집합인 이유는 enrich-targets.ts 머리주석(링크 표에 시각 칸이 없다).
 * 순수 함수(newSinceReview) + 기준선 로더(loadLlmReviewBaselines) + 저자·기관 서재 재료(loadLibraryPaperIds) + 둘을 묶은 페이지용 한 건(libraryReviewOf).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { entityRevisions, paperAuthors } from "@/db/schema";
import { loadInstitutionLibraryPaperIds } from "@/institutions/family";
import { cmpStr } from "@/lib/cmp";
import type { Db } from "@/db/client";
import type { EntityKind } from "./entity-description";

/** 지금 재료 − 마지막 검토가 본 집합(순서는 지금 재료 그대로). 검토가 없으면(undefined) 전부가 새 논문이다. */
export function newSinceReview(current: readonly string[], reviewed: readonly string[] | undefined): string[] {
  const seen = new Set(reviewed ?? []);
  return current.filter((p) => !seen.has(p));
}

export type ReviewBaseline = { reviewedPaperIds: string[]; passDVersion: string | null; createdAt: Date };

/**
 * 엔티티별 **마지막 LLM 검토** — 절 무관, createdAt 최신 1건. ids를 주면 그 엔티티만(페이지의 "언제 기준" 줄 · 검증기 대상 좁히기).
 *
 * 절이 둘이라 한 회차가 이력 2행을 남기지만 둘 다 같은 회차의 같은 논문 집합·같은 버전이라 최신 1건이면
 * 족하다. `actor='llm'`을 거는 것이 이 함수의 핵심이다: 사용자 편집(actor='user')은 "LLM이 그 논문들을
 * 봤다"는 뜻이 아니므로 기준선이 될 수 없다. 사용자 편집이 LLM 검토보다 **최신일 때** 이 필터가 없으면
 * 그 행(reviewedPaperIds=[])이 기준선이 되어 링크 전량이 새 논문으로 보이고, 그 개념은 사용자가 손댄
 * 뒤부터 영원히 매 회차 후보가 된다.
 *
 * 쿼리 1회 + JS 축약이다(엔티티당 조회 = N+1 금지). 대신 **버리는 payload로 값을 치른다**: 엔티티별
 * 최신 1건만 쓰면서 과거 행 전부의 `reviewedPaperIds`를 끌어온다(논문 47편짜리 개념이면 jsonb 한 행이
 * ≈1.7KB다). 부담의 축은 행 수가 아니라 이 payload이고, 그것이 회차마다 단조 증가한다 — no_change까지
 * 남기는 설계라 행이 줄지 않기 때문이다.
 *
 * ⚠ `entity_revisions_entity_created_idx`(entityKind, entityId, createdAt)는 이 쿼리를 **못 받는다**.
 * 여기는 entityId로 좁히지 않아 쓸 수 있는 선행열이 `entityKind` 하나뿐이다(그 인덱스가 실제로 받는
 * 것은 화면의 절별 이력 조회다). 지금 규모(개념 255 + 분야 86, 엔티티마다 회차당 최대 2행)에서는
 * kind 한 쪽 전량 스캔이 더 싸고 단순해 그대로 둔다.
 *
 * 바꿔야 하는 조건: 이 쿼리가 끌어오는 총 payload가 눈에 띄게 무거워질 때(회차 수 × 엔티티 × 링크 수).
 * 그때는 `DISTINCT ON (entity_id) … ORDER BY entity_id, created_at DESC`로 바꾸고, 그 형태에 맞는
 * (entityKind, actor, entityId, createdAt) 인덱스를 함께 얹어야 한다 — 지금 인덱스로는 부족하다.
 */
export async function loadLlmReviewBaselines(db: Db, kind: EntityKind, ids?: readonly string[]): Promise<Map<string, ReviewBaseline>> {
  if (ids !== undefined && ids.length === 0) return new Map();
  const rows = await db
    .select({
      entityId: entityRevisions.entityId,
      reviewedPaperIds: entityRevisions.reviewedPaperIds,
      passDVersion: entityRevisions.passDVersion,
      createdAt: entityRevisions.createdAt, // 기준선 "기록 시각" — 오염 판정(노트가 이보다 늦은가)의 축
    })
    .from(entityRevisions)
    .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.actor, "llm"),
      ...(ids !== undefined ? [inArray(entityRevisions.entityId, [...ids])] : [])))
    // desc = "마지막 검토"의 실체 — 계약: tests "기준선은 최신 LLM 검토다"(오염 치유·게이트 닫힘을
    // 명시 시각으로 핀한다. run-enrich의 수렴 테스트는 트랜잭션 시각 동률 탓에 이 정렬을 비결정적으로만 잡는다).
    .orderBy(desc(entityRevisions.createdAt));

  const out = new Map<string, ReviewBaseline>();
  for (const r of rows) {
    if (!out.has(r.entityId)) out.set(r.entityId, r); // 최신순이므로 처음 만난 행이 마지막 검토다.
  }
  return out;
}

/**
 * 서재 재료 — 저자는 저자 링크(paper_authors), 기관은 기관의 서재 논문 한 벌(institutions/family.ts libraryMembersOf — 산하를 둔 기관은 산하 기관
 * 논문까지 합친 계열, 그 밖은 자기 링크 · 2026-12-02 전엔 직접 링크만 셌다). "내 서재에서" 다시 쓰기의 선별(검증기 library 버킷)과 페이지의
 * "언제 기준" 줄이 같은 집합을 센다(검증기 apply가 이력에 남기는 reviewedPaperIds와도 같은 표). id 순으로 정렬해 돌려준다.
 */
export async function loadLibraryPaperIds(db: Db, kind: "author" | "institution", ids: readonly string[]): Promise<Map<string, string[]>> {
  if (kind === "institution") return loadInstitutionLibraryPaperIds(db, ids);
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const rows = await db.select({ id: paperAuthors.authorId, paperId: paperAuthors.paperId }).from(paperAuthors).where(inArray(paperAuthors.authorId, [...ids]));
  for (const r of rows) out.set(r.id, [...(out.get(r.id) ?? []), r.paperId]);
  for (const list of out.values()) list.sort(cmpStr);
  return out;
}

/** 한 저자·기관의 "내 서재에서" 검토 상태 — 마지막 LLM 검토 시각과 그 뒤 붙은 서재 논문 수. 검토가 한 번도 없으면 null(첫 글은 검증기의 최초 회차가 쓴다). */
export async function libraryReviewOf(db: Db, kind: "author" | "institution", id: string): Promise<{ reviewedAt: Date; fresh: number } | null> {
  const [baselines, papers] = await Promise.all([loadLlmReviewBaselines(db, kind, [id]), loadLibraryPaperIds(db, kind, [id])]);
  const baseline = baselines.get(id);
  if (baseline === undefined) return null;
  return { reviewedAt: baseline.createdAt, fresh: newSinceReview(papers.get(id) ?? [], baseline.reviewedPaperIds).length };
}
