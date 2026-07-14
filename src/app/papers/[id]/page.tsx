import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs } from "@/db/schema";
import { listHighlights, listAnswersByPaper } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import ViewerShell from "./viewer-shell";
import RetryButton from "../../retry-button";
import { CitationSparkline } from "./citation-sparkline";
import { ReferencesTab } from "./references-tab";
import { MetricStrip } from "../../ui";
import CollapsibleViewer from "./collapsible-viewer";
import PaperTabs from "./paper-tabs";

// 하이라이트/코멘트가 실시간으로 변하므로 캐싱하지 않는다 (로드맵 설계 입력 #3의 의도적 결정)
export const dynamic = "force-dynamic";

export default async function PaperPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [paper] = await db.select().from(papers).where(eq(papers.id, id)).catch(() => []);
  if (!paper) notFound();
  const authorRows = await db
    .select({ name: authors.name, affiliation: paperAuthors.affiliation })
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
  const refs = await paperReferencesView(db, id).catch(() => []);

  // 히어로 메타 파생 — 홈과 동일 문법: 1저자 · 연도 · venue · org
  const first = authorRows[0] ?? null;
  const year = paper.publicationDate?.slice(0, 7) ?? null;
  const org = paper.org ?? first?.affiliation ?? null;
  const restAuthors = authorRows.slice(1);

  const highlightItems = initialHighlights.map((h) => ({
    id: h.id,
    page: h.page,
    position: h.position,
    selectedText: h.selectedText,
    comment: h.comment,
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}>
      {/* ── 히어로 ─────────────────────────────────────────── */}
      <header style={{ padding: "1rem 1rem 0.75rem", borderBottom: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: "var(--text)", lineHeight: 1.3 }}>
              {paper.title ?? "(제목 인식 중)"}
            </h1>
            {/* 저자 줄: 1저자 + 외 N명(details 서버 호환 펼침) · 연도 · venue · org */}
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>
              {first ? (
                restAuthors.length > 0 ? (
                  <details style={{ display: "inline" }}>
                    <summary style={{ display: "inline", cursor: "pointer", listStyle: "none" }}>
                      {first.name}
                      <span style={{ color: "var(--link)", marginLeft: 4 }}>외 {restAuthors.length}명</span>
                    </summary>
                    <span style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>
                      {authorRows.map((a) => a.name).join(", ")}
                    </span>
                  </details>
                ) : (
                  <span>{first.name}</span>
                )
              ) : null}
              {[year, paper.venue, org].filter(Boolean).length > 0 && (
                <span>
                  {first ? " · " : ""}
                  {[year, paper.venue, org].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
          </div>
          {/* 우상단 내비 */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flex: "0 0 auto" }}>
            <a href={`/graph?focus=${id}`} style={{
              fontSize: 12,
              color: "var(--link)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "3px 10px",
              textDecoration: "none",
            }}>
              지도에서 점화 →
            </a>
            <a href="/" style={{ fontSize: 13, color: "var(--link)" }}>← 라이브러리</a>
          </div>
        </div>

        {/* 계량 스트립 + 수용 곡선(스트립 우측 flex) */}
        {(paper.citationCount != null ||
          paper.influentialCitationCount != null ||
          paper.referenceCount != null ||
          (paper.citationYears != null && Object.keys(paper.citationYears).length > 0)) && (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 20, marginTop: 12 }}>
            <MetricStrip
              citationCount={paper.citationCount}
              influentialCitationCount={paper.influentialCitationCount}
              referenceCount={paper.referenceCount}
            />
            {paper.citationYears != null && Object.keys(paper.citationYears).length > 0 && (
              <span style={{ display: "inline-block" }}>
                <CitationSparkline years={paper.citationYears} />
              </span>
            )}
          </div>
        )}

        {/* TL;DR 박스 — 좌측 금색 2px 보더 */}
        {paper.tldr && (
          <div
            style={{
              marginTop: 12,
              borderLeft: "2px solid var(--accent-gold)",
              paddingLeft: 10,
            }}
          >
            <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.5 }}>TL;DR</div>
            <div style={{ fontSize: 13, color: "var(--text)", marginTop: 2, lineHeight: 1.5 }}>{paper.tldr}</div>
          </div>
        )}

        {/* 위키 링크는 D-2c 부활 시 복원(홈 내비와 동형) — 실패 재시도만 히어로에 노출 */}
        {failedJobs.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <RetryButton paperId={id} />
          </div>
        )}
      </header>

      {/* ── 접이식 원문 ────────────────────────────────────── */}
      <CollapsibleViewer>
        <ViewerShell
          paperId={id}
          initialHighlights={highlightItems}
          initialAnswers={initialAnswers.map((a) => ({
            id: a.id,
            highlightId: a.highlightId,
            question: a.question,
            answer: a.answer,
            provider: a.provider,
            model: a.model,
          }))}
        />
      </CollapsibleViewer>

      {/* ── 정보 탭 ────────────────────────────────────────── */}
      <PaperTabs
        referenceCount={refs.length}
        highlightCount={highlightItems.length}
        overview={
          // D-2c 위키 뷰가 이 탭을 채운다 — 현재는 초록 전문 + 수용 곡선.
          <div>
            {paper.abstract ? (
              <p style={{ fontSize: 15, lineHeight: 1.6, color: "var(--text)", margin: 0, maxWidth: 760 }}>
                {paper.abstract}
              </p>
            ) : (
              <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>초록이 아직 없습니다.</p>
            )}
            {paper.citationYears != null && Object.keys(paper.citationYears).length > 0 && (
              <div style={{ marginTop: 20 }}>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>연도별 인용 유입</div>
                <div style={{ transform: "scale(1.6)", transformOrigin: "left top" }}>
                  <CitationSparkline years={paper.citationYears} />
                </div>
              </div>
            )}
          </div>
        }
        references={refs.length > 0 ? <ReferencesTab paperId={id} rows={refs} /> : (
          <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>참고문헌이 아직 없습니다.</p>
        )}
        highlights={
          // 하이라이트 목록·선택·AI 질문은 ViewerShell 로컬 state 와 강결합이라 여기선
          // 읽기 전용 목록(문장·코멘트·페이지)만 노출한다. 항목 클릭 → 뷰어 펼침·해당
          // 하이라이트로 스크롤 링크는 후속 과제(상태 승격 필요).
          highlightItems.length === 0 ? (
            <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>
              원문에서 문구를 드래그해 하이라이트를 만들어 보세요.
            </p>
          ) : (
            <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
              {highlightItems.map((h) => (
                <li
                  key={h.id}
                  style={{
                    borderBottom: "1px solid var(--border)",
                    padding: "8px 0",
                    fontSize: 13,
                    color: "var(--text)",
                  }}
                >
                  <span style={{ color: "var(--muted)", marginRight: 6 }}>p.{h.page}</span>
                  {h.selectedText.length > 200 ? `${h.selectedText.slice(0, 200)}…` : h.selectedText}
                  {h.comment && (
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, fontStyle: "italic" }}>
                      {h.comment}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )
        }
      />
    </div>
  );
}
