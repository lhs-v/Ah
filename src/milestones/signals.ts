import { sql, inArray } from "drizzle-orm";
import { papers, edges, paperReception, citations } from "@/db/schema";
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
    db.select({ srcId: edges.srcId, dstId: edges.dstId, type: edges.type }).from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
  ]);
  // 07-18 단일 원천화 후속: 인용 연결은 citations 직접(edges에서 citation 소멸 — 방치 시
  // degree 급감으로 prefilter 강도·재평가 게이트·judge "연결 N"이 왜곡되던 리뷰 발견).
  const citationRows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId })
    .from(citations)
    .where(inArray(citations.status, ["auto", "approved"]));
  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const r of citationRows) {
    degreeMap.set(r.citingId, (degreeMap.get(r.citingId) ?? 0) + 1);
    degreeMap.set(r.citedId, (degreeMap.get(r.citedId) ?? 0) + 1);
  }
  for (const e of edgeRows) {
    if (e.type === "citation") continue; // 잔존 캐시 이중 계상 방지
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
