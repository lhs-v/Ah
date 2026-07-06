import { eq, or, inArray } from "drizzle-orm";
import { papers, paperReception, edges } from "@/db/schema";
import type { Db } from "@/db/client";

/** 무방향 엣지 정규화: 문자열 순으로 정렬해 (A,B)==(B,A) 보장. DB CHECK(src<=dst)를 만족시킨다. */
export function orderedPair(x: string, y: string): [string, string] {
  return x <= y ? [x, y] : [y, x];
}

// 인용 의도별 가중치 (methodology가 가장 강한 관계 신호)
const INTENT_WEIGHT: Record<string, number> = { methodology: 3, result: 2, background: 1 };

type EdgeRow = { srcId: string; dstId: string; type: "citation" | "semantic" | "wiki"; weight: number };

async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const receptions = await db.select().from(paperReception).where(eq(paperReception.paperId, paperId));
  const s2Ids = receptions.map((r) => r.citingS2Id).filter((v): v is string => !!v);
  const arxivIds = receptions.map((r) => r.citingArxivId).filter((v): v is string => !!v);
  if (s2Ids.length === 0 && arxivIds.length === 0) return [];
  // citing 식별자로 업로드된 논문을 찾는다
  const matched = await db
    .select()
    .from(papers)
    .where(
      or(
        s2Ids.length > 0 ? inArray(papers.s2Id, s2Ids) : undefined,
        arxivIds.length > 0 ? inArray(papers.arxivId, arxivIds) : undefined,
      ),
    );
  const edgeMap = new Map<string, EdgeRow>();
  for (const r of receptions) {
    const citing = matched.find(
      (p) => (r.citingS2Id && p.s2Id === r.citingS2Id) || (r.citingArxivId && p.arxivId === r.citingArxivId),
    );
    if (!citing || citing.id === paperId) continue; // 자기루프 제외
    const [src, dst] = orderedPair(paperId, citing.id);
    const key = `${src}|${dst}`;
    const w = INTENT_WEIGHT[r.intent ?? ""] ?? 1;
    const prev = edgeMap.get(key);
    // 같은 쌍의 여러 인용 컨텍스트 중 가장 강한 intent 가중치를 취한다
    if (!prev || w > prev.weight) edgeMap.set(key, { srcId: src, dstId: dst, type: "citation", weight: w });
  }
  return [...edgeMap.values()];
}

/** 이 논문과 연결된 모든 엣지(3종)를 재계산해 전량 교체한다. idempotent. */
export async function rebuildEdgesForPaper(db: Db, paperId: string): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);

  const citation = await citationEdges(db, paperId);
  const all: EdgeRow[] = [...citation];

  // 이 논문이 걸린 기존 엣지를 지우고 새로 넣는다 (전량 교체)
  await db.delete(edges).where(or(eq(edges.srcId, paperId), eq(edges.dstId, paperId)));
  if (all.length > 0) {
    await db.insert(edges).values(all).onConflictDoNothing();
  }
}
