/**
 * 정체성 교정의 결정론 사전 확인 술어 — 저자 검증기 apply(§5.1 mismatch 갈래)와 수동 S2 id 지정 API(§5.3 setS2)가
 * **같은 함수**를 쓴다(K 안에 같은 술어 2벌 금지 — 리뷰가 잡은 자리). tx도 Db로 받는다(benchmark/apply.ts 관례).
 */
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * "ambiguous가 아니다" — 갱신 경로의 **단일 술어**(§5.1 usage 전용 계약). select 버킷 1(갱신 요청)과
 * apply의 refresh 전이 가드가 이 상수를 함께 쓴다(머리주석과 같은 이유 — K 안 2벌 금지). 계약: 정체성이
 * 미확정인 저자는 refresh 회차에 definition·links·소속을 쓰면 안 된다. 웹 버튼·API 409·상태기가 이미 닫지만,
 * 이미 세워진 플래그(요청 → 재검증 → 최초 회차가 ambiguous 판정 — 재검증은 플래그를 안 건드리던 창)가
 * 남아 러너로 새면 안 되므로 러너 쪽에서도 같은 술어로 막는다.
 * 트립와이어: 한쪽만 되돌리면 author-select / author-apply의 "ambiguous + 갱신 플래그" 테스트가 각각 붉어진다.
 * NULL(아직 판정 없음)은 **통과해야 한다** — SQL `ne`는 NULL 행을 떨구므로 isNull과 or로 묶는다.
 */
export const NOT_AMBIGUOUS = or(isNull(authors.identityVerdict), ne(authors.identityVerdict, "ambiguous"));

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
