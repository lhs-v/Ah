import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs } from "@/db/schema";
import { listHighlights, listAnswersByPaper, type HighlightColor } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import RetryButton from "../../retry-button";
import { CitationSparkline } from "./citation-sparkline";
import { ReferencesTab } from "./references-tab";
import { MetricStrip } from "../../ui";
import PaperTabs from "./paper-tabs";
import ReaderSplit, { ReaderBridgeProvider, HighlightJumpList } from "./reader-shell";
import type { HighlightRow, AnswerRow } from "./annotation-layer";
import type { HighlightRects } from "@/viewer/annotations";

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

  // 신 모델(하이라이트 2.0): position은 jsonb HighlightRects{page,rects,anchorText}, color 보유.
  // 리더 셸(annotation-layer)·하이라이트 탭이 공유하는 초기 스냅샷.
  const highlightItems: HighlightRow[] = initialHighlights.map((h) => ({
    id: h.id,
    page: h.page,
    position: h.position as unknown as HighlightRects,
    selectedText: h.selectedText,
    color: (h.color ?? "yellow") as HighlightColor,
    comment: h.comment,
  }));
  const answerItems: AnswerRow[] = initialAnswers.map((a) => ({
    id: a.id,
    highlightId: a.highlightId,
    question: a.question,
    answer: a.answer,
    provider: a.provider,
    model: a.model,
  }));

  // 계량 스트립·수용 곡선 노출 여부(개요 헤더에서 판단).
  const hasMetrics =
    paper.citationCount != null ||
    paper.influentialCitationCount != null ||
    paper.referenceCount != null ||
    (paper.citationYears != null && Object.keys(paper.citationYears).length > 0);
  const hasCitationYears = paper.citationYears != null && Object.keys(paper.citationYears).length > 0;

  return (
    // 히어로 제거(사용자 피드백): 분할 워크스페이스가 페이지의 전부. 제목·저자·계량은 개요 탭 상단
    // 컴팩트 헤더로 이동했고, ← 서재·지도 점화는 ReaderSplit의 슬림 상단 바로 재배치됐다.
    <div>
      {/* ── 분할 워크스페이스(사용자 피드백) ──────────────────────
          좌 50% 원문(리더 2.0) · 우 50% 기능 공간(정보 탭 — D-2c 위키 합류 예정). 슬림 상단 바 +
          분할이 sticky로 화면을 채운다. 접힘 소유·점프 브리지는 ReaderSplit/셸이 가지며, 하이라이트
          탭이 형제로 브리지를 소비하므로 공용 조상 프로바이더로 감싼다.
          정보 탭은 서버에서 조립해 tabs prop으로 넘긴다(page.tsx는 서버 컴포넌트 — 접힘 state 불가). */}
      <ReaderBridgeProvider>
        <ReaderSplit
          paperId={id}
          paperTitle={paper.title ?? null}
          initialHighlights={highlightItems}
          initialAnswers={answerItems}
          tabs={
            <PaperTabs
              referenceCount={refs.length}
              highlightCount={highlightItems.length}
              exportData={{
                paperId: id,
                paperTitle: paper.title ?? null,
                initialHighlights: highlightItems,
                initialAnswers: answerItems,
              }}
              header={
                // 탭 바 위 고정 헤더(D-2r 후속: 개요 탭 안에서 승격 — 어느 탭에서도 문서 정체성이 보이게).
                // 제목·저자·연도/venue/org·계량·TLDR·재시도. 초록·수용 곡선은 개요 탭에 잔류.
                <div style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                  <h1 style={{ fontSize: 17, fontWeight: 700, margin: 0, color: "var(--text)", lineHeight: 1.35 }}>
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

                  {/* 계량 스트립 + 수용 곡선(스트립 우측 flex) */}
                  {hasMetrics && (
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 20, marginTop: 12 }}>
                      <MetricStrip
                        citationCount={paper.citationCount}
                        influentialCitationCount={paper.influentialCitationCount}
                        referenceCount={paper.referenceCount}
                      />
                      {hasCitationYears && (
                        <span style={{ display: "inline-block" }}>
                          <CitationSparkline years={paper.citationYears!} />
                        </span>
                      )}
                    </div>
                  )}

                  {/* TL;DR 박스 — 좌측 금색 2px 보더 */}
                  {paper.tldr && (
                    <div style={{ marginTop: 12, borderLeft: "2px solid var(--accent-gold)", paddingLeft: 10 }}>
                      <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.5 }}>TL;DR</div>
                      <div style={{ fontSize: 13, color: "var(--text)", marginTop: 2, lineHeight: 1.5 }}>{paper.tldr}</div>
                    </div>
                  )}

                  {/* 실패 재시도(히어로에서 이동) */}
                  {failedJobs.length > 0 && (
                    <div style={{ marginTop: 10 }}>
                      <RetryButton paperId={id} />
                    </div>
                  )}
                </div>
              }
              overview={
                // 개요 탭: 초록 전문 → 연도별 인용 유입(수용 곡선). 헤더는 위로 승격됨.
                <div>
                  {paper.abstract ? (
                    <p style={{ fontSize: 15, lineHeight: 1.6, color: "var(--text)", margin: 0, maxWidth: 760 }}>
                      {paper.abstract}
                    </p>
                  ) : (
                    <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>초록이 아직 없습니다.</p>
                  )}
                  {hasCitationYears && (
                    <div style={{ marginTop: 20 }}>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>연도별 인용 유입</div>
                      <div style={{ transform: "scale(1.6)", transformOrigin: "left top" }}>
                        <CitationSparkline years={paper.citationYears!} />
                      </div>
                    </div>
                  )}
                </div>
              }
              references={refs.length > 0 ? <ReferencesTab paperId={id} rows={refs} /> : (
                <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>참고문헌이 아직 없습니다.</p>
              )}
              highlights={
                // 신 모델(색점·문장·메모·페이지) 목록. 항목 클릭 → 리더 셸이 펼침 + scrollToPage
                // (상태를 셸이 소유). 목록은 서버 초기 스냅샷(카드/도색은 셸 내부 소유).
                <HighlightJumpList items={highlightItems} />
              }
            />
          }
        />
      </ReaderBridgeProvider>
    </div>
  );
}
