import { eq, or, inArray, ne, and, desc } from "drizzle-orm";
import { papers, paperReception, embeddings, edges, wikiLinks, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";
import { slugify } from "@/wiki/slug";

/** 무방향 엣지 정규화: 문자열 순으로 정렬해 (A,B)==(B,A) 보장. DB CHECK(src<=dst)를 만족시킨다. */
export function orderedPair(x: string, y: string): [string, string] {
  return x <= y ? [x, y] : [y, x];
}

// 인용 의도별 가중치 (methodology가 가장 강한 관계 신호)
const INTENT_WEIGHT: Record<string, number> = { methodology: 3, result: 2, background: 1 };

const SEMANTIC_TOP_K = 5;
const SEMANTIC_MIN_SCORE = 0.6; // 이 미만 유사도는 엣지로 만들지 않는다 (노이즈 컷)

type EdgeRow = { srcId: string; dstId: string; type: "citation" | "semantic" | "wiki"; weight: number };

type PaperRow = { id: string; s2Id: string | null; arxivId: string | null };

async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const [self] = await db
    .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!self) return [];

  const edgeMap = new Map<string, EdgeRow>();
  const add = (otherId: string, intent: string | null) => {
    if (!otherId || otherId === paperId) return; // 자기루프 제외
    const [src, dst] = orderedPair(paperId, otherId);
    const key = `${src}|${dst}`;
    const w = INTENT_WEIGHT[intent ?? ""] ?? 1;
    const prev = edgeMap.get(key);
    // 같은 쌍의 여러 인용 컨텍스트 중 가장 강한 intent 가중치를 취한다
    if (!prev || w > prev.weight) edgeMap.set(key, { srcId: src, dstId: dst, type: "citation", weight: w });
  };

  // (a) 인바운드: P를 인용한 논문들 — P의 reception. citingS2Id/citingArxivId로 상대 논문을 찾는다.
  const inbound = await db.select().from(paperReception).where(eq(paperReception.paperId, paperId));
  const inS2 = inbound.map((r) => r.citingS2Id).filter((v): v is string => !!v);
  const inArxiv = inbound.map((r) => r.citingArxivId).filter((v): v is string => !!v);
  let citers: PaperRow[] = [];
  if (inS2.length > 0 || inArxiv.length > 0) {
    citers = await db
      .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
      .from(papers)
      .where(
        or(
          inS2.length > 0 ? inArray(papers.s2Id, inS2) : undefined,
          inArxiv.length > 0 ? inArray(papers.arxivId, inArxiv) : undefined,
        ),
      );
  }
  for (const r of inbound) {
    const citing = citers.find(
      (p) => (r.citingS2Id ? p.s2Id === r.citingS2Id : r.citingArxivId ? p.arxivId === r.citingArxivId : false),
    );
    if (citing) add(citing.id, r.intent);
  }

  // (b) 아웃바운드: P가 인용한 논문들 — 다른 논문 reception 중 citingId가 P를 가리키는 행.
  const outConds = [];
  if (self.s2Id) outConds.push(eq(paperReception.citingS2Id, self.s2Id));
  if (self.arxivId) outConds.push(eq(paperReception.citingArxivId, self.arxivId));
  if (outConds.length > 0) {
    const outbound = await db.select().from(paperReception).where(or(...outConds));
    for (const r of outbound) {
      add(r.paperId, r.intent); // r.paperId = 인용당한 논문(=P가 인용한 상대)
    }
  }

  return [...edgeMap.values()];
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
