import { sql, eq, inArray } from "drizzle-orm";
import { papers, edges, paperReception, wikiPages, wikiLinks, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";
import { laneOfFields, OTHER_LANE, type Lane } from "./lanes";
import { slugify } from "@/wiki/slug";
import { orderedPair } from "./edges";

export const CONCEPT_MIN_PAPERS = 3; // 유령 개념(슬러그 드리프트) 필터 — 실측 29개 승격 (스펙 §4)

export type G2Node = {
  id: string; // 논문 uuid 또는 "concept:{slug}"
  kind: "paper" | "concept";
  title: string;
  alias: string;
  lane: Lane;
  t: number | null; // 연+월 연속 스케일 x값. 개념·무날짜는 null(자유 배치)
  isMilestone: boolean;
  degree: number;
  reception: number;
  org: string | null;
  createdAtMs: number; // 신생 글로우(lastVisit 대비) 판정용
  citationCount: number | null; // §2.1 실제 인용수(S2). null=미수확. nodeRadiusByCitations 소비.
  influentialCitationCount: number | null; // §2.1 영향력 인용수(S2). null=미수확. 발광 스케일 소비.
};
// cites: source=신논문(방향 도출, 동월은 directed=false) / concept: 논문→개념 / semantic·wiki: 무방향
export type G2Link = {
  source: string;
  target: string;
  type: "cites" | "concept" | "semantic" | "wiki";
  weight: number;
  directed: boolean;
  tier?: "load" | "nominal"; // cites 전용 (§3.3 — 상시 잉크 필터의 술어)
  grade?: number;            // 하중 신호 수 1~3 (§3.3 — 3등급 잉크)
};
export type Graph2 = { nodes: G2Node[]; links: G2Link[] };

export const monthValue = (pub: string | null): number | null => {
  if (!pub || !/^\d{4}/.test(pub)) return null;
  const year = parseInt(pub.slice(0, 4), 10);
  const month = /^\d{4}-(\d{2})/.test(pub) ? parseInt(pub.slice(5, 7), 10) : 6; // 연도만 있으면 연중
  return year + (month - 0.5) / 12;
};

export async function loadGraph2(db: Db): Promise<Graph2> {
  const [paperRows, edgeRows, receptionRows, pages, links, citationRows] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        fields: papers.fields,
        publicationDate: papers.publicationDate,
        isMilestone: papers.isMilestone,
        org: papers.org,
        createdAt: papers.createdAt,
        citationCount: papers.citationCount,
        influentialCitationCount: papers.influentialCitationCount,
      })
      .from(papers),
    db.select().from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
    db.select({ slug: wikiPages.slug, paperId: wikiPages.paperId }).from(wikiPages).where(eq(wikiPages.type, "paper")),
    db.select().from(wikiLinks),
    db.select().from(citations).where(inArray(citations.status, ["auto", "approved"])),
  ]);

  // tierMap 키 = orderedPair 정규화(무방향). citations는 방향쌍이지만 edges 대응은 쌍당 1행이라 안전.
  const tierMap = new Map(
    citationRows.map((r) => [orderedPair(r.citingId, r.citedId).join("|"), r]),
  );

  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }

  // paper 페이지 → 논문 매핑 + 개념 승격 집계 (서로 다른 논문 수 기준, slugify로 드리프트 재정규화)
  const pageToPaper = new Map(pages.filter((p) => p.paperId).map((p) => [p.slug, p.paperId!] as const));
  const conceptPapers = new Map<string, Set<string>>();
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    if (!paperId) continue;
    const concept = slugify(l.toSlug);
    if (!concept) continue; // 빈/정크 slug 방어 — 상류(parseWikiLinks) 불변식에 기대지 않고 자체 방어
    const set = conceptPapers.get(concept) ?? new Set<string>();
    set.add(paperId);
    conceptPapers.set(concept, set);
  }
  const promoted = [...conceptPapers.entries()].filter(([, s]) => s.size >= CONCEPT_MIN_PAPERS);

  // 논문 레인 1패스: fields 기반
  const paperLane = new Map<string, Lane | null>();
  for (const p of paperRows) paperLane.set(p.id, laneOfFields(p.fields ?? []));

  // 개념 레인 = 연결 논문(fields 보유) 다수결
  const conceptLane = new Map<string, Lane>();
  for (const [concept, ids] of promoted) {
    const counts = new Map<Lane, number>();
    for (const id of ids) {
      const lane = paperLane.get(id);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    conceptLane.set(concept, best?.[0] ?? OTHER_LANE);
  }

  // 2패스: fields 없는 논문 레인 추정
  // [A] semantic 이웃 다수결 (§2.1 이탈 승인):
  //   fieldsOfStudy는 'Computer Science' 수준으로 조야(실측) — 저장·표시 전용, 레인은 semantic 이웃 다수결(§2.1 이탈 승인)
  //   edgeRows(type==="semantic")에서 해당 논문의 이웃을 weight 내림차순 상위 5 선정.
  //   이웃들의 paperLane(1패스 결과, null 제외) 최빈값 — 동률이면 해당 레인 이웃 weight 합이 큰 쪽.
  // [B] 개념 다수결 — wiki 동결(D-2c까지) 중이라 항상 공집합이지만 로직 보존(D-2c가 채운다).
  // [C] null → OTHER_LANE 폴백 (노드 조립 단계에서 처리).

  // semantic 이웃 인덱스 구축: paperId → [{neighborId, weight}]
  const semanticNeighbors = new Map<string, { neighborId: string; weight: number }[]>();
  for (const e of edgeRows) {
    if (e.type !== "semantic") continue;
    // edges는 무방향(srcId·dstId 중 어느 쪽이 X든 이웃은 반대편)
    const addNeighbor = (paperId: string, neighborId: string) => {
      const arr = semanticNeighbors.get(paperId) ?? [];
      arr.push({ neighborId, weight: e.weight });
      semanticNeighbors.set(paperId, arr);
    };
    addNeighbor(e.srcId, e.dstId);
    addNeighbor(e.dstId, e.srcId);
  }

  // [A] semantic 이웃 다수결
  for (const p of paperRows) {
    if (paperLane.get(p.id)) continue; // 1패스에서 이미 결정
    const neighbors = (semanticNeighbors.get(p.id) ?? [])
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 5); // weight 내림차순 상위 5
    if (neighbors.length === 0) continue;

    const counts = new Map<Lane, number>();
    const weightSums = new Map<Lane, number>();
    for (const { neighborId, weight } of neighbors) {
      const lane = paperLane.get(neighborId);
      if (!lane) continue; // 1패스 null 이웃은 제외
      counts.set(lane, (counts.get(lane) ?? 0) + 1);
      weightSums.set(lane, (weightSums.get(lane) ?? 0) + weight);
    }
    if (counts.size === 0) continue;

    // 최빈값 선택, 동률이면 weight 합 큰 쪽
    const best = [...counts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1]; // 빈도 내림차순
      return (weightSums.get(b[0]) ?? 0) - (weightSums.get(a[0]) ?? 0); // 동률 → weight 합
    })[0];
    paperLane.set(p.id, best?.[0] ?? null);
  }

  // [B] 개념 다수결 — D-2c까지 잔존(wiki 동결 중이라 항상 공집합이지만 삭제 금지)
  const promotedSet = new Set(promoted.map(([c]) => c));
  const paperConcepts = new Map<string, string[]>();
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    if (!paperId) continue;
    const concept = slugify(l.toSlug);
    if (!concept) continue; // 빈/정크 slug 방어 — 상류(parseWikiLinks) 불변식에 기대지 않고 자체 방어
    if (!promotedSet.has(concept)) continue;
    const arr = paperConcepts.get(paperId) ?? [];
    arr.push(concept);
    paperConcepts.set(paperId, arr);
  }
  for (const p of paperRows) {
    if (paperLane.get(p.id)) continue;
    const counts = new Map<Lane, number>();
    for (const c of paperConcepts.get(p.id) ?? []) {
      const lane = conceptLane.get(c);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    paperLane.set(p.id, best?.[0] ?? null);
  }

  const tMap = new Map(paperRows.map((p) => [p.id, monthValue(p.publicationDate)] as const));

  const nodes: G2Node[] = [
    ...paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      return {
        id: p.id,
        kind: "paper" as const,
        title,
        alias: nodeAlias(title),
        lane: paperLane.get(p.id) ?? OTHER_LANE,
        t: tMap.get(p.id) ?? null,
        isMilestone: p.isMilestone,
        degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0,
        org: p.org,
        createdAtMs: p.createdAt.getTime(),
        citationCount: p.citationCount ?? null,
        influentialCitationCount: p.influentialCitationCount ?? null,
      };
    }),
    ...promoted.map(([concept, ids]) => ({
      id: `concept:${concept}`,
      kind: "concept" as const,
      title: concept,
      alias: concept,
      lane: conceptLane.get(concept) ?? OTHER_LANE,
      t: null,
      isMilestone: false,
      degree: ids.size,
      reception: 0,
      org: null,
      createdAtMs: 0,
      citationCount: null,
      influentialCitationCount: null,
    })),
  ];

  const linksOut: G2Link[] = [];
  for (const e of edgeRows) {
    if (e.type === "citation") {
      const ts = tMap.get(e.srcId);
      const td = tMap.get(e.dstId);
      const meta = tierMap.get(orderedPair(e.srcId, e.dstId).join("|"));
      // 인용 방향 = 신→구 (동월·무날짜는 방향 미상 — 오표시 방지, 스펙 §12)
      if (ts != null && td != null && ts !== td) {
        const [src, dst] = ts > td ? [e.srcId, e.dstId] : [e.dstId, e.srcId];
        linksOut.push({ source: src, target: dst, type: "cites", weight: e.weight, directed: true, tier: meta?.tier ?? "nominal", grade: meta?.grade ?? 0 });
      } else {
        linksOut.push({ source: e.srcId, target: e.dstId, type: "cites", weight: e.weight, directed: false, tier: meta?.tier ?? "nominal", grade: meta?.grade ?? 0 });
      }
    } else {
      linksOut.push({ source: e.srcId, target: e.dstId, type: e.type as "semantic" | "wiki", weight: e.weight, directed: false });
    }
  }
  for (const [concept, ids] of promoted) {
    for (const id of ids) {
      linksOut.push({ source: id, target: `concept:${concept}`, type: "concept", weight: 1, directed: false });
    }
  }

  return { nodes, links: linksOut };
}
