/**
 * 인용 확인 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 citation 행) — 인박스 로더(구 GET /api/reconcile
 * 본문을 옮겼다 — 그 GET은 소비처가 없어 지웠다).
 *
 * 두 질문, 한 덱(신원 먼저 · 중요도 뒤). 술어는 src/citations/awaiting.ts 한 벌:
 *   identity    CITATION_AWAITING_USER(status='pending') — 3층 퍼지·짧은 제목 probable 매칭. "이 참고문헌이 서재의 이 논문인가?" —
 *               대기 수(counts.ts citation)와 같은 상수.
 *   importance  CITATION_IMPORTANCE_OPTIONAL(auto ∧ needsLlm ∧ 구 judge 판정 없음) — 연결은 확실하나 규칙이 성격을 못 정한 쌍.
 *               "하중인가 명목인가?" — 선택(대기 수 밖). /status "규칙 미판정 인용" 수(status-data needsLlm)와 같은 상수.
 * 순서: 질문별로 묶고, 그 안은 인용하는 논문 제목 → 인용된 논문 제목(같은 논문의 참고문헌이 이어 나온다 — 맥락 전환을 줄인다).
 * 피인용 서지(1저자·저자 수·연도·arXiv)를 동봉한다(07-18 대조 UI — 발췌와 나란히). 중요도 판단 재료로 본문 멘션 문장 최대 3.
 */
import { and, asc, count, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, citationMentions, citations, paperAuthors, papers } from "@/db/schema";
import { CITATION_AWAITING_USER, CITATION_IMPORTANCE_OPTIONAL } from "@/citations/awaiting";
import { yearStr } from "@/lib/year";
import { cmpStr } from "@/lib/cmp";

export type CitationSignals = {
  matchKey?: string; excerpt?: string;
  influential?: boolean; intents?: string[]; mentionCount?: number; sections?: string[];
  triangleImplied?: boolean;
  llmJudged?: boolean; llmTier?: "load" | "nominal"; llmConfidence?: number;
  /** 3층 퍼지 매칭 근거(07-18 대조 UI) — 매처가 "왜 같은 논문이라 봤는지". */
  matchEvidence?: { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
};

export type CitationItem = {
  kind: "identity" | "importance";
  citingId: string; citedId: string; citingTitle: string; citedTitle: string;
  citedArxivId: string | null; citedYear: string | null;
  citedFirstAuthor: string | null; citedAuthorCount: number;
  /** 본문 멘션 문장(최대 3) — 중요도 판단 재료(07-18). */
  mentions: string[];
  signals: CitationSignals;
};

const MENTIONS_PER_PAIR = 3;
const pairKey = (it: { citingId: string; citedId: string }) => `${it.citingId}|${it.citedId}`;

export async function loadCitationDeck(db: Db): Promise<CitationItem[]> {
  const rows = await db
    .select()
    .from(citations)
    .where(or(CITATION_AWAITING_USER, CITATION_IMPORTANCE_OPTIONAL));
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const metaRows = ids.length
    ? await db
        .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, pub: papers.publicationDate })
        .from(papers)
        .where(inArray(papers.id, ids))
    : [];
  const metaOf = new Map(metaRows.map((p) => [p.id, p]));
  const citedIds = [...new Set(rows.map((r) => r.citedId))];
  const firstRows = citedIds.length
    ? await db
        .select({ paperId: paperAuthors.paperId, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
        .where(and(inArray(paperAuthors.paperId, citedIds), eq(paperAuthors.position, 0)))
    : [];
  const firstOf = new Map(firstRows.map((a) => [a.paperId, a.name]));
  const countRows = citedIds.length
    ? await db
        .select({ paperId: paperAuthors.paperId, n: count() })
        .from(paperAuthors)
        .where(inArray(paperAuthors.paperId, citedIds))
        .groupBy(paperAuthors.paperId)
    : [];
  const countOf = new Map(countRows.map((c) => [c.paperId, Number(c.n)]));
  // 멘션은 덱의 쌍만 — 인용하는 논문 단위로 읽으면 그 논문의 다른 참고문헌 멘션까지 전부 온다(결정마다 refresh로 다시 읽는다).
  const mentionRows = rows.length
    ? await db
        .select({ citingId: citationMentions.citingId, citedId: citationMentions.citedId, sentence: citationMentions.sentence })
        .from(citationMentions)
        .where(sql`(${citationMentions.citingId}, ${citationMentions.citedId}) in (${sql.join(
          rows.map((r) => sql`(${r.citingId}::uuid, ${r.citedId}::uuid)`),
          sql`, `,
        )})`)
        .orderBy(asc(citationMentions.ord))
    : [];
  const mentionsOf = new Map<string, string[]>();
  for (const m of mentionRows) {
    const k = pairKey(m);
    const arr = mentionsOf.get(k) ?? [];
    if (arr.length < MENTIONS_PER_PAIR) arr.push(m.sentence);
    mentionsOf.set(k, arr);
  }
  const items: CitationItem[] = rows.map((r) => {
    const cited = metaOf.get(r.citedId);
    return {
      kind: r.status === "pending" ? "identity" : "importance",
      citingId: r.citingId, citedId: r.citedId,
      citingTitle: metaOf.get(r.citingId)?.title ?? "(제목 미상)",
      citedTitle: cited?.title ?? "(제목 미상)",
      citedArxivId: cited?.arxivId ?? null,
      citedYear: yearStr(cited?.pub),
      citedFirstAuthor: firstOf.get(r.citedId) ?? null,
      citedAuthorCount: countOf.get(r.citedId) ?? 0,
      mentions: mentionsOf.get(pairKey(r)) ?? [],
      signals: (r.signals ?? {}) as CitationSignals,
    };
  });
  const rank = (it: CitationItem) => (it.kind === "identity" ? 0 : 1);
  return items.sort((a, b) =>
    rank(a) - rank(b)
    || cmpStr(a.citingTitle, b.citingTitle)
    || cmpStr(a.citedTitle, b.citedTitle)
    || cmpStr(pairKey(a), pairKey(b)));
}
