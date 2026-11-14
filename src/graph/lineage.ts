import { eq, or, and, inArray } from "drizzle-orm";
import { papers, paperReferences, citations, citationMentions } from "@/db/schema";
import type { Db } from "@/db/client";
import { monthValue } from "./query2";
import { ensureCrossFor } from "@/insights/cross-attention";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";

type EdgeLike = { srcId: string; dstId: string; type: string };

/** 방향 있는 직계 인용 이웃. 조상=나보다 과거(내가 인용), 후손=나보다 미래(나를 인용).
 * 방향은 t(월값)로 도출 — 동시점·무날짜는 방향 미상이라 제외(오표시 방지, query2.ts와 동일 원칙).
 * 입력 계약: edgeRows는 selfId 셀프 루프를 포함하지 않는다고 가정하며(위 가드로 방어),
 * 같은 쌍이 중복 등장하면 결과에도 중복될 수 있다(호출자는 DB PK로 유니크한 edges를 넘긴다). */
export function directCitationNeighbors(
  selfId: string,
  edgeRows: EdgeLike[],
  tOf: Map<string, number | null>,
): { ancestors: string[]; descendants: string[] } {
  const selfT = tOf.get(selfId) ?? null;
  const ancestors: string[] = [];
  const descendants: string[] = [];
  if (selfT == null) return { ancestors, descendants };
  for (const e of edgeRows) {
    if (e.type !== "citation") continue;
    const other = e.srcId === selfId ? e.dstId : e.dstId === selfId ? e.srcId : null;
    if (!other || other === selfId) continue; // 셀프 루프 방어(엣지 정규화상 발생하지 않지만 계약 명시)
    const ot = tOf.get(other) ?? null;
    if (ot == null || ot === selfT) continue; // 방향 미상
    if (ot < selfT) ancestors.push(other);
    else descendants.push(other);
  }
  return { ancestors, descendants };
}

export type LineageItem = {
  id: string;
  title: string;
  publicationDate: string | null;
  /** 인용 의도 — 조상은 내가 그 논문을 인용한 의도, 후손은 그 논문이 나를 인용한 의도. */
  intent: string | null;
  insight: string | null;
  /** 인용 신호 뱃지 (§3.3). citations 행이 없으면 기본값. */
  tier: "load" | "nominal" | null;
  grade: number;
  influential: boolean;
  /** 대사 신호 ②(S2 intents 배열에 methodology 포함) — 카드 체크리스트 원천. decideTier와 동일 술어. */
  methodology: boolean;
  mentionCount: number;
  sections: string[];
  /** 왜 이어졌나(별빛 띠 §10) — 인용한 쪽 PDF 본문에서 이 쌍을 부른 문장 하나(서재 자체 파싱 citation_mentions, S2 호출 없음). 없으면 null. */
  evidence: { sentence: string; section: string } | null;
};
export type Lineage = {
  ancestors: LineageItem[];
  descendants: LineageItem[];
  // (구 wikiSlug(이 논문의 paper 위키 페이지 slug)는 08-04 제거 — W1-A3에서 계보 카드의 "위키 →"
  //  링크가 사라진 뒤로 아무도 읽지 않는데 0행 wiki_pages를 조회해 항상 null을 싣고 있었다.
  //  실측: 코퍼스 103편 전량 wikiSlug=null. 위키 2.0 부활 시 새 원천 기준으로 다시 실을 것.)
  /** self의 발행일(카드 헤더 연도) — 없으면 null. */
  selfDate: string | null;
  /** 주목 교차 수(E-4 §5): 내 밑줄 × 세상의 문장 근접 매칭 수. 캐시(attention_cross) lazy 재계산 후 집계.
   *  카드 미니 허브가 표시만 한다 — 별도 fetch 없이 계보 응답에 편입(가드레일: 무저장, 캐시는 예외 1테이블). */
  crossCount: number;
};

/** 본문 인용 문장 고르기의 절 순위 — 방법이 가장 "어떻게 썼나"를 말하고, 서론·기타는 나열일 때가 많다. */
export const EVIDENCE_SECTION_RANK: Record<string, number> = { method: 0, experiment: 1, related: 2, intro: 3, other: 4 };

/** PDF에서 뽑은 문장 다듬기 — 공백 한 칸, 줄바꿈 하이픈("par- ticular" → "particular", 뒤가 소문자일 때만), 길면 자른다. */
export function cleanEvidence(s: string, max = 300): string {
  const t = s.replace(/\s+/g, " ").replace(/(\p{L})- (\p{Ll})/gu, "$1$2").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** 쌍("citing|cited")마다 문장 하나 — 절 순위가 앞선 것, 같으면 ord가 작은(먼저 나온) 것. */
export function pickEvidence(
  rows: readonly { citingId: string; citedId: string; ord: number; sentence: string; section: string }[],
): Map<string, { sentence: string; section: string }> {
  const best = new Map<string, { sentence: string; section: string; rank: number; ord: number }>();
  for (const m of rows) {
    const key = `${m.citingId}|${m.citedId}`;
    const rank = EVIDENCE_SECTION_RANK[m.section] ?? 5;
    const cur = best.get(key);
    if (!cur || rank < cur.rank || (rank === cur.rank && m.ord < cur.ord)) best.set(key, { sentence: m.sentence, section: m.section, rank, ord: m.ord });
  }
  return new Map([...best].map(([k, v]) => [k, { sentence: cleanEvidence(v.sentence), section: v.section }]));
}

export async function loadLineage(db: Db, paperId: string): Promise<Lineage | null> {
  const [self] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!self) return null; // 미존재 논문 — route가 404로(다른 papers API와 일관, 07-20)

  // 07-18 단일 원천화: 직계 이웃은 1급 진실 citations 직접(edges citation 캐시 폐지).
  // directCitationNeighbors 계약(EdgeLike·t 비교 방향 판정)은 유지 — citations엔 동월 쌍이
  // 없어(§2.1 시간 게이트) 결과 동일.
  const edgeRows = (
    await db
      .select({ citingId: citations.citingId, citedId: citations.citedId })
      .from(citations)
      .where(
        and(
          or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)),
          inArray(citations.status, CONFIRMED_CITATION_STATUSES),
        ),
      )
  ).map((r) => ({ srcId: r.citingId, dstId: r.citedId, type: "citation" as const }));
  const allPapers = await db
    .select({ id: papers.id, title: papers.title, s2Id: papers.s2Id, arxivId: papers.arxivId, pub: papers.publicationDate })
    .from(papers);
  const tOf = new Map(allPapers.map((p) => [p.id, monthValue(p.pub)] as const));
  const { ancestors: ancIds, descendants: descIds } = directCitationNeighbors(paperId, edgeRows, tOf);

  const infoOf = new Map(allPapers.map((p) => [p.id, p] as const));

  // 아웃바운드: 내가 인용한 논문들의 intent (조상 방향)
  const myRefs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const intentFor = (otherId: string): string | null => {
    const info = infoOf.get(otherId);
    if (!info) return null;
    const r = myRefs.find(
      (x) => (x.citedS2Id && x.citedS2Id === info.s2Id) || (x.citedArxivId && x.citedArxivId === info.arxivId),
    );
    return r?.intents?.[0] ?? null; // W1-E24: 단수 intent 컬럼 제거 — intents[0] 직독(동치)
  };

  // self의 s2Id/arxivId를 인용한 후손들의 intent (인바운드 — edges.ts (b) 참조)
  const inboundConds = [];
  if (self.s2Id) inboundConds.push(eq(paperReferences.citedS2Id, self.s2Id));
  if (self.arxivId) inboundConds.push(eq(paperReferences.citedArxivId, self.arxivId));
  const inboundRefs = inboundConds.length > 0
    ? await db.select().from(paperReferences).where(or(...inboundConds))
    : [];
  const descIntentOf = new Map<string, string | null>();
  for (const r of inboundRefs) if (!descIntentOf.has(r.paperId)) descIntentOf.set(r.paperId, r.intents?.[0] ?? null);

  // W1-E25: edgeInsights 봉인 — 전량 select 제거. insight는 null 고정(타입 유지 — lineage-card는 null-safe).
  //   D-2c 부활 시 여기서 (citingId, citedId) 스코프 select로 복원할 것(구 전량 로드는 스케일 함정).

  // 인용 신호 뱃지용 citations 한 번 로드 — N+1 없이 Map으로 키: "citingId|citedId"
  const citationRows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, tier: citations.tier, grade: citations.grade, signals: citations.signals })
    .from(citations)
    .where(or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)));
  const citationMap = new Map(citationRows.map((r) => [`${r.citingId}|${r.citedId}`, r]));

  const citationSignals = (citing: string, cited: string) => {
    const r = citationMap.get(`${citing}|${cited}`);
    if (!r) return { tier: null as "load" | "nominal" | null, grade: 0, influential: false, methodology: false, mentionCount: 0, sections: [] as string[] };
    const sig = r.signals as Record<string, unknown>;
    return {
      tier: r.tier as "load" | "nominal" | null,
      grade: r.grade,
      influential: Boolean(sig?.influential),
      methodology: Array.isArray(sig?.intents) && (sig.intents as unknown[]).includes("methodology"),
      mentionCount: typeof sig?.mentionCount === "number" ? sig.mentionCount : 0,
      sections: Array.isArray(sig?.sections) ? (sig.sections as string[]) : [],
    };
  };

  // 왜 이어졌나(별빛 띠 §10): 이 논문이 걸린 쌍의 본문 인용 문장을 한 번에 — 쌍마다 절 순위(evidenceRank)가 가장 앞선 것, 같으면 먼저 나온 것.
  const mentionRows = await db
    .select({ citingId: citationMentions.citingId, citedId: citationMentions.citedId, ord: citationMentions.ord, sentence: citationMentions.sentence, section: citationMentions.section })
    .from(citationMentions)
    .where(or(eq(citationMentions.citingId, paperId), eq(citationMentions.citedId, paperId)));
  const evidenceOf = pickEvidence(mentionRows);

  // Change 2: infoOf에 없는 id는 flatMap으로 건너뜀 (방어 가드)
  const build = (ids: string[], dir: "anc" | "desc"): LineageItem[] =>
    ids.flatMap((id) => {
      const info = infoOf.get(id);
      if (!info) return [];
      const [citing, cited] = dir === "anc" ? [paperId, id] : [id, paperId];
      const signals = citationSignals(citing, cited);
      return [{
        id,
        title: info.title ?? "(제목 미상)",
        publicationDate: info.pub,
        intent: dir === "anc" ? intentFor(id) : (descIntentOf.get(id) ?? null),
        insight: null, // W1-E25: edgeInsights 봉인 — D-2c 부활 전까지 항상 null
        ...signals,
        evidence: evidenceOf.get(`${citing}|${cited}`) ?? null,
      }];
    });

  // 주목 교차 수(§5): highlights가 있을 때만 의미 — ensureCrossFor가 lazy 재계산 후 캐시 행 수를 반환한다.
  //   하이라이트 0이면 0(캐시 정리 포함). 실패해도 계보 응답은 지연 없이 내보낸다(교차는 0으로 강등).
  let crossCount = 0;
  try {
    crossCount = await ensureCrossFor(db, paperId);
  } catch {
    crossCount = 0;
  }

  return {
    ancestors: build(ancIds, "anc"),
    descendants: build(descIds, "desc"),
    selfDate: self.publicationDate ?? null,
    crossCount,
  };
}
