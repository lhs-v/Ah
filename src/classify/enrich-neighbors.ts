/**
 * 절 보강 `related` 절의 재료 — 이 엔티티와 **같은 논문에 함께 걸린 개념**(스펙 §4 ②).
 *
 * 왜 필요한가: `related` 절의 계약은 "내 서재에 있는 개념 slug로만 가리킨다"인데, 프롬프트가 그
 * 목록을 주지 않으면 LLM은 자기가 아는 개념 이름으로 slug를 **지어낸다**(벤치마크 links의 "추측 URL
 * 금지"와 같은 실패형 — prompts.ts ENRICH_BENCHMARK_LINKS_RULE). 후보 목록이 그 자리의 유일한 방어다.
 *
 * 왜 임베딩이 아닌가: 개념 임베딩(method_embeddings·mxbai)은 큐레이터와 개념 페이지의 것이다(스펙
 * §3.1·§4 ⑤). 프롬프트가 그쪽을 쓰면 절 보강이 러너의 `claude -p` 말고 **두 번째 외부 의존**(Ollama)을
 * 갖게 되고, 임베딩이 아직 없는 신생 개념에서 후보가 빈손이 된다. 공유 논문은 링크 표만 보면 되고
 * (결정론·추가 의존 0), "같은 논문에 함께 나온다"는 관계 자체가 '차이를 말할 값어치'의 1차 근사다.
 * 페이지(T9)가 임베딩 이웃을 유사도와 함께 따로 보여주므로 두 정의가 갈린다는 사실도 화면에 드러난다
 * — 타입 이름도 갈라 둔다(여기 NeighborConcept · 임베딩 쪽 EmbeddingNeighbor, 코디네이터 R18).
 *
 * 형제: 같은 호출자(runEnrich)가 부르는 발췌 수집은 enrich-excerpts.ts다 — **논문 집합을 호출자가
 * 정해 넘긴다**는 규율도 거기서 그대로 가져왔다(상한에 걸린 회차에 LLM이 못 본 논문의 개념을
 * 후보로 세우지 않는다). 집계 쿼리의 형태는 verify/author/prompt.ts의 "서재 공저자 상위 5"와 같다
 * (count(*)::int · groupBy · desc(count) → asc(name) · limit).
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EntityKind } from "./entity-description";

/** 프롬프트에 싣는 후보 수 상한. 12는 한 줄이 ≈40자라 ≈500자 — 발췌(최대 80편 × 400자) 옆에서
 *  무시할 수 있는 크기이고, 이보다 길면 LLM이 목록을 그대로 옮겨 적는 나열 절이 된다. */
export const RELATED_CANDIDATE_MAX = 12;

/** 후보 한 줄. `sharedPapers`는 **이번 회차에 보여준 논문 안에서의** 공유 편수다(전체 공유 수가
 *  아니다 — 상한 회차에 프롬프트가 자기가 못 본 논문을 근거로 말하지 않게 한다). */
export type NeighborConcept = { slug: string; name: string; sharedPapers: number };

export async function collectRelatedConcepts(
  db: Db,
  entity: { kind: EntityKind; id: string },
  paperIds: readonly string[],
  max: number = RELATED_CANDIDATE_MAX,
): Promise<NeighborConcept[]> {
  // 빈 배열 가드는 왕복 1회를 아낀다(loadEntitySections의 같은 가드와 같은 이유 — inArray가 빈 배열에
  // `false`를 내므로 결과는 같지만 커넥션은 잡는다).
  if (paperIds.length === 0) return [];
  return db
    .select({
      slug: methods.slug,
      name: methods.name,
      // bigint는 드라이버가 문자열로 준다 — ::int 캐스트가 숫자를 보장한다(같은 파일 형제 쿼리 관례).
      sharedPapers: sql<number>`count(*)::int`,
    })
    .from(paperMethods)
    .innerJoin(methods, eq(methods.id, paperMethods.methodId))
    .where(
      and(
        inArray(paperMethods.paperId, [...paperIds]),
        // 죽은 slug(merged·discarded)를 후보로 주면 LLM이 리다이렉트되는 개념을 가리킨다 —
        // 시스템 패키지의 개념 어휘가 active만인 것과 같은 판단(context-package.ts).
        eq(methods.status, "active"),
        // 자기 자신 제외는 **개념 대상일 때만**이다: 분야·벤치마크의 id는 다른 테이블의 것이라
        // methods.id와 같을 수 없고, 같은 값이 우연히 와도 그 개념은 정당한 후보다.
        ...(entity.kind === "method" ? [ne(methods.id, entity.id)] : []),
      ),
    )
    .groupBy(methods.id, methods.slug, methods.name)
    // 공유 편수 내림차순 → slug 오름차순(동수의 결정론 — 같은 DB가 같은 프롬프트를 내야 한다).
    .orderBy(desc(sql`count(*)`), asc(methods.slug))
    .limit(max);
}
