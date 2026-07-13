import { eq, or, inArray, ne, and, desc } from "drizzle-orm";
import { papers, citations, embeddings, edges, wikiLinks, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";
import { slugify } from "@/wiki/slug";

/** 무방향 엣지 정규화: 문자열 순으로 정렬해 (A,B)==(B,A) 보장. DB CHECK(src<=dst)를 만족시킨다. */
export function orderedPair(x: string, y: string): [string, string] {
  return x <= y ? [x, y] : [y, x];
}

const SEMANTIC_TOP_K = 5;
const SEMANTIC_MIN_SCORE = 0.6; // 이 미만 유사도는 엣지로 만들지 않는다 (노이즈 컷)

type EdgeRow = { srcId: string; dstId: string; type: "citation" | "semantic" | "wiki"; weight: number };

async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  // 1급 진실 citations(auto|approved)에서 파생 (§2.7). weight=grade(하중 신호 수, 최소 1) —
  // 구 INTENT_WEIGHT(1~3)를 대체하되 스케일 호환(기존 렌더·테스트의 1~3 가정 유지).
  const rows = await db
    .select()
    .from(citations)
    .where(
      and(
        or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)),
        inArray(citations.status, ["auto", "approved"]),
      ),
    );
  return rows.map((r) => {
    const [src, dst] = orderedPair(r.citingId, r.citedId);
    return { srcId: src, dstId: dst, type: "citation" as const, weight: Math.max(1, r.grade) };
  });
}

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

async function wikiCorefEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  // 이 논문의 위키 페이지(paper 타입). 제목 변경으로 옛 slug 페이지가 남아 복수가 될 수 있으므로
  // 최신(updatedAt) 하나를 결정적으로 고른다 (비결정적 첫 행 방지, 리뷰 Minor).
  const [selfPage] = await db
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.paperId, paperId), eq(wikiPages.type, "paper")))
    .orderBy(desc(wikiPages.updatedAt))
    .limit(1);
  if (!selfPage) return [];
  // 이 논문 페이지가 링크한 대상들 (slugify 재정규화로 드리프트 흡수)
  const selfLinks = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, selfPage.slug));
  const selfTargets = new Set(selfLinks.map((l) => slugify(l.toSlug)));
  if (selfTargets.size === 0) return [];

  // 다른 논문 페이지들 (paper 타입, 자기 제외)
  const otherPages = await db
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.type, "paper"), ne(wikiPages.id, selfPage.id)));
  const out: EdgeRow[] = [];
  for (const op of otherPages) {
    if (!op.paperId || op.paperId === paperId) continue;
    const opLinks = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, op.slug));
    const shared = new Set(opLinks.map((l) => slugify(l.toSlug)).filter((s) => selfTargets.has(s)));
    if (shared.size > 0) {
      const [src, dst] = orderedPair(paperId, op.paperId);
      out.push({ srcId: src, dstId: dst, type: "wiki", weight: shared.size });
    }
  }
  return out;
}

/** 코퍼스 전 논문의 엣지를 재파생한다. 백필(citations 재구축) 뒤 새 쌍을 그래프에 반영하는 용도.
 * 반환=처리한 논문 수. 쌍이 양 논문에서 두 번 재계산되나 rebuildEdgesForPaper가 idempotent라 무해. */
export async function rebuildAllEdges(db: Db): Promise<number> {
  const ids = await db.select({ id: papers.id }).from(papers);
  for (const p of ids) await rebuildEdgesForPaper(db, p.id);
  return ids.length;
}

/** 이 논문과 연결된 모든 엣지(3종)를 재계산해 전량 교체한다. idempotent. */
export async function rebuildEdgesForPaper(db: Db, paperId: string): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);

  const citation = await citationEdges(db, paperId);
  const semantic = await semanticEdges(db, paperId);
  const wiki = await wikiCorefEdges(db, paperId);
  const all: EdgeRow[] = [...citation, ...semantic, ...wiki];

  // delete+insert를 트랜잭션으로 원자화 — 크래시 시 반쪽 상태 방지
  await db.transaction(async (tx) => {
    await tx.delete(edges).where(or(eq(edges.srcId, paperId), eq(edges.dstId, paperId)));
    if (all.length > 0) {
      await tx.insert(edges).values(all).onConflictDoNothing();
    }
  });
}
