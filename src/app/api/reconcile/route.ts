import { NextResponse } from "next/server";
import { eq, inArray, and, count } from "drizzle-orm";
import { db } from "@/db/client";
import { citations, papers, paperAuthors, authors } from "@/db/schema";
import { parseReconcileDecision } from "./validate";
import { decideCitation } from "./decide";

export const dynamic = "force-dynamic";

/** pending(3층 퍼지) 목록 — 인박스가 제목·근거·발췌를 보여준다 (§2.2·§8).
 * 07-18 경로 A 대조 UI: 피인용 서지(1저자·저자 수·연도·arXiv)를 동봉 — 발췌와 나란히 대조. */
export async function GET() {
  const rows = await db.select().from(citations).where(eq(citations.status, "pending"));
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
  return NextResponse.json(
    rows.map((r) => {
      const cited = metaOf.get(r.citedId);
      return {
        citingId: r.citingId, citedId: r.citedId,
        citingTitle: metaOf.get(r.citingId)?.title ?? "(제목 미상)",
        citedTitle: cited?.title ?? "(제목 미상)",
        citedArxivId: cited?.arxivId ?? null,
        citedYear: cited?.pub && /^\d{4}/.test(cited.pub) ? cited.pub.slice(0, 4) : null,
        citedFirstAuthor: firstOf.get(r.citedId) ?? null,
        citedAuthorCount: countOf.get(r.citedId) ?? 0,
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
    if (result === "not_pending") return NextResponse.json({ error: "pending 상태의 해당 쌍 없음" }, { status: 404 });
    return NextResponse.json({ ok: true, status: result }); // 추출 전 응답 계약 유지({ ok, status })
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
