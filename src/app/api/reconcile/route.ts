import { NextResponse } from "next/server";
import { eq, inArray, and, or, sql, count, asc } from "drizzle-orm";
import { db } from "@/db/client";
import { citations, papers, paperAuthors, authors, citationMentions } from "@/db/schema";
import { parseReconcileDecision } from "./validate";
import { decideCitation } from "./decide";
import { yearStr } from "@/lib/year";

export const dynamic = "force-dynamic";

/** 인용 확인 목록 — pending(3층 퍼지 신원) + 규칙 미판정(status auto ∧ signals.needsLlm ∧ 구 judge 판정 없음 —
 * 2026-09-24 judge 은퇴 뒤 인용 중요도 덱의 공급원, 술어는 src/ops/status-data.ts needsLlm 셈과 한 벌).
 * 07-18 경로 A 대조 UI: 피인용 서지(1저자·저자 수·연도·arXiv)를 동봉 — 발췌와 나란히 대조. */
export async function GET() {
  const rows = await db
    .select()
    .from(citations)
    .where(
      or(
        eq(citations.status, "pending"),
        and(eq(citations.status, "auto"), sql`(${citations.signals} -> 'needsLlm') = 'true'::jsonb`, sql`(${citations.signals} -> 'llmJudged') is distinct from 'true'::jsonb`),
      ),
    );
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
  // 성격 판정(B) 판단 재료(07-18 사용자): 점수가 아니라 모델이 봤던 증거(본문 멘션 문장)를
  // 사람에게도 — 쌍별 최대 3문장.
  const citingIds = [...new Set(rows.map((r) => r.citingId))];
  const mentionRows = citingIds.length
    ? await db
        .select({ citingId: citationMentions.citingId, citedId: citationMentions.citedId, sentence: citationMentions.sentence })
        .from(citationMentions)
        .where(inArray(citationMentions.citingId, citingIds))
        .orderBy(asc(citationMentions.ord))
    : [];
  const mentionsOf = new Map<string, string[]>();
  for (const m of mentionRows) {
    const k = `${m.citingId}|${m.citedId}`;
    const arr = mentionsOf.get(k) ?? [];
    if (arr.length < 3) arr.push(m.sentence);
    mentionsOf.set(k, arr);
  }
  return NextResponse.json(
    rows.map((r) => {
      const cited = metaOf.get(r.citedId);
      return {
        mentions: mentionsOf.get(`${r.citingId}|${r.citedId}`) ?? [],
        citingId: r.citingId, citedId: r.citedId,
        citingTitle: metaOf.get(r.citingId)?.title ?? "(제목 미상)",
        citedTitle: cited?.title ?? "(제목 미상)",
        citedArxivId: cited?.arxivId ?? null,
        citedYear: yearStr(cited?.pub),
        citedFirstAuthor: firstOf.get(r.citedId) ?? null,
        citedAuthorCount: countOf.get(r.citedId) ?? 0,
        // 덱 분기의 원천(2026-09-24): pending = 신원 질문(퍼지·짧은 제목 probable) · auto = 성격 질문(규칙 미판정)
        status: r.status,
        signals: r.signals,
      };
    }),
  );
}

export async function POST(req: Request) {
  const parsed = parseReconcileDecision(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId·citedId + (approve | tier) 필요" }, { status: 400 });
  try {
    const result = await decideCitation(db, parsed.citingId, parsed.citedId, parsed.decision);
    if (result === "not_pending") return NextResponse.json({ error: "not_found", message: "pending 상태의 해당 쌍 없음" }, { status: 404 });
    return NextResponse.json({ ok: true, status: result }); // 추출 전 응답 계약 유지({ ok, status })
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
