import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs, wikiPages } from "@/db/schema";
import { listHighlights, listAnswersByPaper } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import ViewerShell from "./viewer-shell";
import RetryButton from "../../retry-button";
import { CitationSparkline } from "./citation-sparkline";
import { ReferencesTab } from "./references-tab";

// 하이라이트/코멘트가 실시간으로 변하므로 캐싱하지 않는다 (로드맵 설계 입력 #3의 의도적 결정)
export const dynamic = "force-dynamic";

export default async function PaperPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [paper] = await db.select().from(papers).where(eq(papers.id, id)).catch(() => []);
  if (!paper) notFound();
  const authorRows = await db
    .select({ name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.paperId, id))
    .orderBy(asc(paperAuthors.position));
  const initialHighlights = await listHighlights(db, id);
  const initialAnswers = await listAnswersByPaper(db, id);
  const failedJobs = await db
    .select({ id: ingestJobs.id })
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, id), eq(ingestJobs.status, "failed")));
  const wikiSlugRow = await db
    .select({ slug: wikiPages.slug })
    .from(wikiPages)
    .where(eq(wikiPages.paperId, id));
  const refs = await paperReferencesView(db, id).catch(() => []);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <a href="/" style={{ fontSize: 13 }}>← 라이브러리</a>
        <strong style={{ marginLeft: 12 }}>{paper.title ?? "(제목 인식 중)"}</strong>
        <span style={{ marginLeft: 8, fontSize: 13, color: "#555" }}>
          {authorRows.map((a) => a.name).join(", ")}
        </span>
        <span style={{ marginLeft: 8, fontSize: 12, color: "#777" }}>
          {[paper.venue, paper.publicationDate].filter(Boolean).join(" · ")}
        </span>
        {paper.citationCount != null && (
          <span style={{ marginLeft: 8, fontSize: 12, color: "#8a94ad" }}>
            인용 {paper.citationCount.toLocaleString()}
            {paper.influentialCitationCount != null && paper.influentialCitationCount > 0
              ? ` (영향력 ${paper.influentialCitationCount.toLocaleString()})`
              : ""}
            {paper.referenceCount != null ? ` · 참고문헌 ${paper.referenceCount}` : ""}
          </span>
        )}
        {paper.tldr && (
          <span
            style={{
              display: "block",
              marginTop: 4,
              marginLeft: 0,
              fontSize: 12,
              color: "#555",
              borderLeft: "3px solid #c0c9db",
              paddingLeft: 8,
              fontStyle: "italic",
            }}
          >
            {paper.tldr}
          </span>
        )}
        {paper.citationYears != null && Object.keys(paper.citationYears).length > 0 && (
          <span style={{ display: "inline-block", marginLeft: 8, verticalAlign: "middle" }}>
            <CitationSparkline years={paper.citationYears} />
          </span>
        )}
        {wikiSlugRow[0] && (
          <a href={`/wiki/${encodeURIComponent(wikiSlugRow[0].slug)}`} style={{ marginLeft: 12, fontSize: 13 }}>
            위키 페이지 →
          </a>
        )}
        {failedJobs.length > 0 && (
          <span style={{ marginLeft: 12 }}>
            <RetryButton paperId={id} />
          </span>
        )}
      </header>
      <ViewerShell
        paperId={id}
        initialHighlights={initialHighlights.map((h) => ({
          id: h.id,
          page: h.page,
          position: h.position,
          selectedText: h.selectedText,
          comment: h.comment,
        }))}
        initialAnswers={initialAnswers.map((a) => ({
          id: a.id,
          highlightId: a.highlightId,
          question: a.question,
          answer: a.answer,
          provider: a.provider,
          model: a.model,
        }))}
      />
      {refs.length > 0 && <ReferencesTab paperId={id} rows={refs} />}
    </div>
  );
}
