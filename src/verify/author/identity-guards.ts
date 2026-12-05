/**
 * 정체성 교정의 결정론 사전 확인 술어 — 저자 검증기 apply(§5.1 mismatch 갈래)와 수동 S2 id 지정 API(§5.3 setS2)가
 * **같은 함수**를 쓴다(K 안에 같은 술어 2벌 금지 — 리뷰가 잡은 자리). tx도 Db로 받는다(benchmark/apply.ts 관례).
 */
import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { NOT_WORTH_ASKING_AUTHOR, WORTH_ASKING_AUTHOR } from "@/authors/worth-asking";

/**
 * "ambiguous가 아니다" — 갱신 경로의 **단일 술어**(§5.1 신원 미확정은 갱신하지 않는다). select 버킷 1(갱신 요청)과
 * apply의 refresh 전이 가드가 이 상수를 함께 쓴다(머리주석과 같은 이유 — K 안 2벌 금지). 계약: 정체성이
 * 미확정인 저자는 refresh 회차에 definition·links·소속을 쓰면 안 된다. 웹 버튼·API 409·상태기가 이미 닫지만,
 * 이미 세워진 플래그(요청 → 재검증 → 최초 회차가 ambiguous 판정 — 재검증은 플래그를 안 건드리던 창)가
 * 남아 러너로 새면 안 되므로 러너 쪽에서도 같은 술어로 막는다.
 * 트립와이어: 한쪽만 되돌리면 author-select / author-apply의 "ambiguous + 갱신 플래그" 테스트가 각각 붉어진다.
 * NULL(아직 판정 없음)은 **통과해야 한다** — SQL `ne`는 NULL 행을 떨구므로 isNull과 or로 묶는다.
 */
export const NOT_AMBIGUOUS = or(isNull(authors.identityVerdict), ne(authors.identityVerdict, "ambiguous"));

/**
 * 검증기가 모호로 끝냈고(ambiguous) 재검증 대기가 아니다(identity_checked_at NOT NULL — 재검증 API만 내린다: 내려가 있으면 검증기 최초 버킷
 * 차례지 사람 차례가 아니다). 합쳐진 행은 빠진다(저자 스펙 §17 — 정본의 일). 사람에게 물을지는 아래 두 술어가 가른다.
 */
const AMBIGUOUS_UNRESOLVED = and(eq(authors.identityVerdict, "ambiguous"), isNotNull(authors.identityCheckedAt), isNull(authors.mergedIntoId));

/**
 * "사람 판단 차례" — 위 ∧ 사람에게 물을 만한 저자(src/authors/worth-asking.ts — 팀 보고서를 뺀 서재 논문 3편 이상). 인박스 author 흐름의 대기 술어
 * **한 벌** — 수(src/inbox/counts.ts)와 카드 로더(src/inbox/load-author.ts)가 이 상수를 함께 쓴다(2026-10-04 인박스 스펙 §2 author 행).
 */
export const AMBIGUOUS_AWAITING_USER = and(AMBIGUOUS_UNRESOLVED, WORTH_ASKING_AUTHOR);
/** 그 반쪽 — 묻지 않고 둔 모호 저자(/status 한 줄 — src/ops/status-data.ts). 저자 페이지의 "확인 전"은 그대로다. */
export const AMBIGUOUS_NOT_ASKED = and(AMBIGUOUS_UNRESOLVED, NOT_WORTH_ASKING_AUTHOR);

/**
 * 사전 확인 (ii)(스펙 §5.1) — 후보 id가 **다른** authors 행의 s2_author_id·s2_id_aliases 어디에도 없는가.
 * 점유 = 행 병합 상황이라 이 사이클은 자동화하지 않는다(§5.2) → apply는 ambiguous 강등, API는 409. 자기 행은
 * 제외한다(되돌리기 뒤 재지정처럼 후보가 자기 s2_id_aliases에 있는 경우는 정상 경로).
 * jsonb 포함 술어는 `@>`(T2 resolveAuthor의 byS2 조회와 같은 문법 — PGlite도 지원).
 */
export async function s2IdTakenByOther(db: Db, s2AuthorId: string, exceptAuthorId: string): Promise<boolean> {
  const rows = await db
    .select({ id: authors.id })
    .from(authors)
    .where(and(
      ne(authors.id, exceptAuthorId),
      or(
        eq(authors.s2AuthorId, s2AuthorId),
        sql`${authors.s2IdAliases} @> ${JSON.stringify([s2AuthorId])}::jsonb`,
      ),
    ))
    .limit(1);
  return rows.length > 0;
}
