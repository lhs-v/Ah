import { desc, eq, or } from "drizzle-orm";
import { papers, citations, citationMentions, paperReferences, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";

// 관계 탭 데이터 (E-3 §3): 유래 Top5(citingId=이 논문)·파급 Top5(citedId=이 논문), grade 내림.
// 각 행에 실 signals(TierBadge용)+문맥 1문장.
//
// 문맥 문장 원천(실측 기반 — plan의 "citations.evidence"는 존재하지 않는 필드였다. §1.9 개선):
//  · 유래(내가 X를 인용): citation_mentions(citing=나, cited=X) 첫 문장 → signals.excerpt →
//    paperReferences.intents[0](X 매칭) 순 폴백.
//  · 파급(X가 나를 인용): citation_mentions(citing=X, cited=나) 첫 문장(= X 본문이 나를 언급) →
//    paperReception.text(citing s2/arxiv 매칭 — 코퍼스 내 인용자는 사실상 미매칭이나 계약상 유지) 폴백.
// reception은 무명 외부 인용자 표본이라(스키마 §2.4) 코퍼스 내부 후손과는 거의 안 맞는다 — 그래서
// citation_mentions가 1차 원천.

export type RelationSignals = {
  tier: "load" | "nominal" | null;
  grade: number;
  influential: boolean;
  mentionCount: number;
  sections: string[];
};

export type RelationRow = RelationSignals & {
  paperId: string; // 상대 논문(코퍼스 내)
  title: string;
  year: number | null;
  context: string | null; // 문맥 1문장
};

export type Relations = { origins: RelationRow[]; impacts: RelationRow[] };

const TOP_N = 5;

function yearOf(pub: string | null): number | null {
  if (!pub) return null;
  const y = Number(pub.slice(0, 4));
  return Number.isFinite(y) ? y : null;
}

function readSignals(sig: Record<string, unknown> | null, tier: "load" | "nominal" | null, grade: number): RelationSignals {
  const s = sig ?? {};
  return {
    tier,
    grade,
    influential: Boolean((s as { influential?: unknown }).influential),
    mentionCount: typeof (s as { mentionCount?: unknown }).mentionCount === "number" ? (s as { mentionCount: number }).mentionCount : 0,
    sections: Array.isArray((s as { sections?: unknown }).sections) ? ((s as { sections: string[] }).sections) : [],
  };
}

export async function loadRelations(db: Db, paperId: string): Promise<Relations> {
  const [self] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!self) return { origins: [], impacts: [] };

  // 코퍼스 논문 정보(제목·연도·식별자) 한 번 로드.
  const allPapers = await db
    .select({ id: papers.id, title: papers.title, pub: papers.publicationDate, s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(papers);
  const infoOf = new Map(allPapers.map((p) => [p.id, p] as const));

  // 유래: citingId=나. grade 내림, 동률은 mentionCount 큰 순(결정론) — grade만으론 동률 다발.
  const originCites = await db
    .select({ citedId: citations.citedId, tier: citations.tier, grade: citations.grade, signals: citations.signals })
    .from(citations)
    .where(eq(citations.citingId, paperId))
    .orderBy(desc(citations.grade));
  // 파급: citedId=나.
  const impactCites = await db
    .select({ citingId: citations.citingId, tier: citations.tier, grade: citations.grade, signals: citations.signals })
    .from(citations)
    .where(eq(citations.citedId, paperId))
    .orderBy(desc(citations.grade));

  // 문맥용 citation_mentions — 이 논문이 걸린 쌍 전부(양방향) 1회 로드. 키 "citing|cited" → 첫(ord 최소) 문장.
  const mentionRows = await db
    .select({ citingId: citationMentions.citingId, citedId: citationMentions.citedId, ord: citationMentions.ord, sentence: citationMentions.sentence })
    .from(citationMentions)
    .where(or(eq(citationMentions.citingId, paperId), eq(citationMentions.citedId, paperId)))
    .orderBy(citationMentions.ord);
  const firstMention = new Map<string, string>();
  for (const m of mentionRows) {
    const key = `${m.citingId}|${m.citedId}`;
    if (!firstMention.has(key)) firstMention.set(key, m.sentence);
  }

  // 유래 폴백: 내 paperReferences의 intents[0](상대 s2/arxiv 매칭 — W1-E24 단수 컬럼 제거).
  const myRefs = await db
    .select({ citedS2Id: paperReferences.citedS2Id, citedArxivId: paperReferences.citedArxivId, intents: paperReferences.intents })
    .from(paperReferences)
    .where(eq(paperReferences.paperId, paperId));

  // 파급 폴백: 내 reception 중 citing s2/arxiv로 매칭.
  const recRows = await db
    .select({ text: paperReception.text, citingS2Id: paperReception.citingS2Id, citingArxivId: paperReception.citingArxivId })
    .from(paperReception)
    .where(eq(paperReception.paperId, paperId));

  const cleanSentence = (s: string): string => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > 240 ? `${t.slice(0, 240)}…` : t;
  };

  const originContext = (otherId: string): string | null => {
    const m = firstMention.get(`${paperId}|${otherId}`);
    if (m) return cleanSentence(m);
    const other = infoOf.get(otherId);
    if (other) {
      const r = myRefs.find(
        (x) => (x.citedS2Id && x.citedS2Id === other.s2Id) || (x.citedArxivId && x.citedArxivId === other.arxivId),
      );
      if (r?.intents?.[0]) return r.intents[0];
    }
    return null;
  };

  const impactContext = (otherId: string): string | null => {
    const m = firstMention.get(`${otherId}|${paperId}`);
    if (m) return cleanSentence(m);
    const other = infoOf.get(otherId);
    if (other) {
      const rec = recRows.find(
        (x) => (x.citingS2Id && x.citingS2Id === other.s2Id) || (x.citingArxivId && x.citingArxivId === other.arxivId),
      );
      if (rec?.text) return cleanSentence(rec.text);
    }
    return null;
  };

  // 정렬: grade 내림(스펙 주 정렬) → 동률은 mentionCount 내림(문맥 있는 행 우선 노출) → paperId 오름
  // (결정론 타이브레이커). grade 동률이 다발이라 2차 키가 없으면 Top5가 비결정적이었다.
  const sortRows = (rows: RelationRow[]): RelationRow[] =>
    rows.sort((a, b) => b.grade - a.grade || b.mentionCount - a.mentionCount || a.paperId.localeCompare(b.paperId));

  const buildOrigin = (): RelationRow[] =>
    sortRows(
      originCites.flatMap((c) => {
        const info = infoOf.get(c.citedId);
        if (!info) return [];
        return [{
          paperId: c.citedId,
          title: info.title ?? "(제목 미상)",
          year: yearOf(info.pub),
          context: originContext(c.citedId),
          ...readSignals(c.signals as Record<string, unknown>, c.tier, c.grade),
        }];
      }),
    ).slice(0, TOP_N);

  const buildImpact = (): RelationRow[] =>
    sortRows(
      impactCites.flatMap((c) => {
        const info = infoOf.get(c.citingId);
        if (!info) return [];
        return [{
          paperId: c.citingId,
          title: info.title ?? "(제목 미상)",
          year: yearOf(info.pub),
          context: impactContext(c.citingId),
          ...readSignals(c.signals as Record<string, unknown>, c.tier, c.grade),
        }];
      }),
    ).slice(0, TOP_N);

  return { origins: buildOrigin(), impacts: buildImpact() };
}
