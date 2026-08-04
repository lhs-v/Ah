import { eq, or, ne } from "drizzle-orm";
import { papers, embeddings, edges } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";

/** 무방향 엣지 정규화: 문자열 순으로 정렬해 (A,B)==(B,A) 보장. DB CHECK(src<=dst)를 만족시킨다. */
export function orderedPair(x: string, y: string): [string, string] {
  return x <= y ? [x, y] : [y, x];
}

const SEMANTIC_TOP_K = 5;
const SEMANTIC_MIN_SCORE = 0.6; // 이 미만 유사도는 엣지로 만들지 않는다 (노이즈 컷)

// 07-18 단일 원천화: citation 파생 캐시 폐지 — 지도(query2)·계보(lineage)가 1급 진실 citations를
// 직접 읽는다(§6.5 ④ "재계산 가능한 것은 저장하지 않는다"). 08-04 위키 동결 정리 후 edges는 semantic 전용.
// 잔존 citation 행은 0024 마이그레이션이 정리, enum 값 자체는 W1-E22(0026)에서 제거.
type EdgeRow = { srcId: string; dstId: string; type: "semantic" | "wiki"; weight: number };

async function semanticEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const [self] = await db.select().from(embeddings).where(eq(embeddings.paperId, paperId));
  if (!self) return [];
  const others = await db.select().from(embeddings).where(ne(embeddings.paperId, paperId));
  return others
    .map((o) => ({ id: o.paperId, score: cosineSimilarity(self.vector, o.vector) }))
    .filter((o) => o.score >= SEMANTIC_MIN_SCORE)
    .sort((x, y) => y.score - x.score)
    .slice(0, SEMANTIC_TOP_K)
    .map((o) => {
      const [src, dst] = orderedPair(paperId, o.id);
      // 유사도(0~1)를 1~100 정수 가중치로 (엣지 굵기 표현용)
      return { srcId: src, dstId: dst, type: "semantic" as const, weight: Math.round(o.score * 100) };
    });
}

// (구 wikiCorefEdges(위키 공동참조 → wiki 엣지)는 08-04 제거 — 2026-07-13 위키 동결로 wiki_pages·
//  wiki_links가 0행이 돼 이 함수는 매 호출 0개를 생산하고 있었다. 빈 테이블을 읽는 경로는 조용히 빈
//  결과를 내므로 되살아나도 눈에 띄지 않는다(2026-07-24 개념 dedup 무력화 사고와 같은 형태). 위키 2.0
//  부활 시 새 원천(methods/tasks) 위에 다시 세울 것 — 이 구현의 복원이 아니다. 회귀 방어는
//  tests/graph/wiki-freeze.test.ts.)

// (구 rebuildAllEdges(코퍼스 전량 엣지 재파생)는 07-19 제거 — 07-18 citations 단일 원천화로
//  지도는 citations를 직읽고, semantic 엣지는 논문별 rebuildEdgesForPaper(embed/graph 스텝)로
//  충분해 전량 재파생 호출처가 소멸했다. 필요 시 papers 순회 + rebuildEdgesForPaper로 재구성 가능.)

/** 이 논문과 연결된 엣지(semantic)를 재계산해 전량 교체한다. idempotent.
 * citation은 07-18 단일 원천화로 여기서 제외 — citations가 곧 지도 링크의 원천. */
export async function rebuildEdgesForPaper(db: Db, paperId: string): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);

  const all: EdgeRow[] = await semanticEdges(db, paperId);

  // delete+insert를 트랜잭션으로 원자화 — 크래시 시 반쪽 상태 방지
  await db.transaction(async (tx) => {
    await tx.delete(edges).where(or(eq(edges.srcId, paperId), eq(edges.dstId, paperId)));
    if (all.length > 0) {
      await tx.insert(edges).values(all).onConflictDoNothing();
    }
  });
}
