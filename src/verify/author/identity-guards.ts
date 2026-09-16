/**
 * 정체성 교정의 결정론 사전 확인 술어 — 저자 검증기 apply(§5.1 mismatch 갈래)와 수동 S2 id 지정 API(§5.3 setS2)가
 * **같은 함수**를 쓴다(K 안에 같은 술어 2벌 금지 — 리뷰가 잡은 자리). tx도 Db로 받는다(benchmark/apply.ts 관례).
 */
import { and, eq, ne, or, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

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
