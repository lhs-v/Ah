import { sql } from "drizzle-orm";
import { papers, edges, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import type { PaperSignal } from "./types";
import { laneOfFields, OTHER_LANE } from "@/graph/lanes";

export async function collectSignals(db: Db): Promise<PaperSignal[]> {
  const [paperRows, edgeRows, receptionRows] = await Promise.all([
    db
      .select({
        id: papers.id, title: papers.title, pub: papers.publicationDate, venue: papers.venue,
        org: papers.org, corpusAxis: papers.corpusAxis, corpusReason: papers.corpusReason,
        isMilestone: papers.isMilestone, fields: papers.fields,
      })
      .from(papers),
    db.select({ srcId: edges.srcId, dstId: edges.dstId }).from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
  ]);
  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }
  return paperRows.map((p) => ({
    id: p.id,
    title: p.title ?? "(제목 미상)",
    year: p.pub ? p.pub.slice(0, 4) : null,
    venue: p.venue,
    org: p.org,
    corpusAxis: p.corpusAxis,
    corpusReason: p.corpusReason,
    isMilestone: p.isMilestone,
    degree: degreeMap.get(p.id) ?? 0,
    reception: receptionMap.get(p.id) ?? 0,
    lane: laneOfFields(p.fields ?? []) ?? OTHER_LANE,
  }));
}
