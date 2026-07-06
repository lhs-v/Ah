import { papers, edges } from "@/db/schema";
import type { Db } from "@/db/client";

export type GraphNode = { id: string; title: string; kind: string; year: string | null };
export type GraphLink = { source: string; target: string; type: string; weight: number };
export type Graph = { nodes: GraphNode[]; links: GraphLink[] };

export async function loadGraph(db: Db): Promise<Graph> {
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, kind: papers.kind, pub: papers.publicationDate })
    .from(papers);
  const edgeRows = await db.select().from(edges);
  return {
    nodes: paperRows.map((p) => ({
      id: p.id,
      title: p.title ?? "(제목 미상)",
      kind: p.kind,
      year: p.pub ? p.pub.slice(0, 4) : null,
    })),
    links: edgeRows.map((e) => ({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight })),
  };
}
