import { sql } from "drizzle-orm";
import { papers, edges, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";

export type GraphNode = {
  id: string;
  title: string;
  isMilestone: boolean; // 이정표 지위 (금테) — kind(출처)와 분리
  year: string | null;
  degree: number; // 이 노드에 붙은 엣지 수 (그래프 중심성 → 크기)
  reception: number; // paper_reception 수 (학문적 반향 → 색 농도)
  alias: string; // 라벨에 쓸 짧은 별칭
};
// weight 의미는 type별로 다르다: semantic=코사인 유사도×100 정수(0~100),
// citation=인용 의도 가중치(1~3), wiki=공유 개념 수. (src/graph/edges.ts 참조)
export type GraphLink = { source: string; target: string; type: string; weight: number };
export type Graph = { nodes: GraphNode[]; links: GraphLink[] };

export async function loadGraph(db: Db): Promise<Graph> {
  // 서로 독립적인 세 조회 — 병렬 실행
  const [paperRows, edgeRows, receptionRows] = await Promise.all([
    db
      .select({ id: papers.id, title: papers.title, isMilestone: papers.isMilestone, pub: papers.publicationDate })
      .from(papers),
    db.select().from(edges),
    // 노드별 reception 수 (한 번의 group by). ::int로 캐스트해 postgres-js가 bigint/문자열이 아닌 number 반환.
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
  ]);
  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));

  // 노드별 degree (엣지 양끝 카운트)
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }

  return {
    nodes: paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      return {
        id: p.id,
        title,
        isMilestone: p.isMilestone,
        year: p.pub ? p.pub.slice(0, 4) : null,
        degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0,
        alias: nodeAlias(title),
      };
    }),
    links: edgeRows.map((e) => ({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight })),
  };
}
