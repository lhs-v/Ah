// E-1 Task 3: note_concept_link 제안 행에 유사 후보(similar)를 동봉하는 공통 헬퍼 — /inbox 로더와
// 허브 "제안" 탭 로더가 각자 구현하면 파편화이므로 여기 한 곳으로 수렴한다(C-2에서 타입을 공유한 것과
// 같은 원칙). active methods를 1회만 로드해 각 행에 similarConcepts(slug, methods, 3)을 붙인다.
// task는 CWC 고정 어휘라 유사 후보가 불필요 — 이 헬퍼는 concept 행 배열에만 적용한다(호출측이 필터링).
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { methods } from "@/db/schema";
import { similarConcepts, type SimilarConcept } from "./similar-concepts";

/** conceptLinks(이미 note_concept_link로 필터링된 행)에 similar를 채워 반환한다. 빈 배열이면
 *  DB 조회를 건너뛴다(불필요한 쿼리 방지). */
export async function attachSimilarConcepts<T extends { slug: string }>(
  db: Db,
  conceptLinks: T[],
  n = 3,
): Promise<(T & { similar: SimilarConcept[] })[]> {
  if (conceptLinks.length === 0) return [];
  const activeMethods = await db
    .select({ slug: methods.slug, name: methods.name, aliases: methods.aliases })
    .from(methods)
    .where(eq(methods.status, "active"));
  return conceptLinks.map((row) => ({ ...row, similar: similarConcepts(row.slug, activeMethods, n) }));
}
