import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs, venues, paperNotes } from "@/db/schema";
import { tKo } from "@/app/terms";
import { venueLabel, parseLeaderboard } from "@/app/display-helpers";
import VenueConnect from "./venue-connect";
import { listHighlights, listAnswersByPaper, type HighlightColor } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import RetryButton from "../../retry-button";
import { ReferencesTab } from "./references-tab";
import { RelationsTab } from "./relations-tab";
import { loadRelations } from "@/citations/relations-view";
import { loadPaperHubData } from "./paper-hub-data";
import { loadPaperSuggestions } from "./paper-suggestions-data";
import PaperSuggestionsTab from "./paper-suggestions-tab";
import { ensureCrossFor, crossHitsByHighlight, type CrossHit } from "@/insights/cross-attention";
import { loadCitedBy } from "@/citations/reception-view";
import { CitedByTab } from "./cited-by-tab";
import { HubThumbnail } from "./hub-thumbnail";
import { OverviewResources } from "./overview-resources";
// BenchEval은 papers.benchEvals 컬럼 형상(C 수출 경계) — 수확이 자체 사용하므로 ingest에 남고
// 화면은 type-only import(S-Task C3 판단 — parseLeaderboard·venueLabel은 display-helpers로 이동).
import type { BenchEval } from "@/ingest/cwc";
import { MetricStrip } from "../../ui";
import PaperTabs from "./paper-tabs";
import NoteView from "./note-view";
import { getNoteSummary, type NoteSections } from "@/notes/types";
import { flattenNoteAnchors } from "@/notes/anchor-color";
import ReaderSplit, { ReaderBridgeProvider, HighlightJumpList } from "./reader-shell";
import { AttachPdf } from "./attach-pdf";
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
  // 허브 헤더·개요 자원(태스크·개념 칩·저장소·아티팩트) — 논문 1편 스코프 단순 조회.
  const hub = await loadPaperHubData(db, id).catch(() => ({
    taskChips: [],
    paperArea: null,
    conceptChips: [],
    benchmarkChips: [],
    officialRepos: [],
    communityRepos: [],
    artifacts: [],
  }));
  // 관계 탭(유래·파급 Top5+문맥·미니 계보) — Task 7.
  const relations = await loadRelations(db, id).catch(() => ({ origins: [], impacts: [] }));
  // 제안 탭(A-1b) — 전역 /inbox와 동일 원천(classify_inbox pending note_task_link/note_concept_link/
  // note_benchmark_link — 벤치마크 편입은 플랜 Task 6 Step 1c).
  const suggestions = await loadPaperSuggestions(db, id).catch(() => ({ taskLinks: [], conceptLinks: [], benchmarkLinks: [] }));
  // 정리 노트(H-1 §5) — 개요 탭 예약석 실현. 없으면 undefined(기존 개요는 그대로 유지).
  const [note] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, id));
  // 리드 요약(h1-4) 유무 — 있으면 S2 tldr 박스를 숨긴다(중복 제거, 사용자 07-24).
  const noteSummary = note ? getNoteSummary(note.sections as NoteSections) : null;

  // 주목 교차(E-4 §5) — 허브 로드 시 lazy 재계산 후 highlightId별 세상 문장 조회. 실패는 조용히 빈 맵
  // (인사이트는 부가 — 본문·탭 회귀를 막는다). 클라 직렬화 위해 Map → Record 변환.
  const crossByHighlight: Record<string, CrossHit[]> = {};
  try {
    await ensureCrossFor(db, id);
    const crossMap = await crossHitsByHighlight(db, id);
    for (const [hlId, hits] of crossMap) crossByHighlight[hlId] = hits;
  } catch {
    // 인사이트 실패는 무시(본문·탭은 계속)
  }
  // 피인용 탭(07-17 — 구 "세상의 밑줄" PDF 오버레이 대체): 인용 논문 단위 그룹 + 인용 문장.
  const citedByGroups = await loadCitedBy(db, id).catch(() => []);

  // 히어로 메타 파생 — 홈과 동일 문법: 1저자 · 연도 · venue · org
  const first = authorRows[0] ?? null;
  const year = paper.publicationDate?.slice(0, 7) ?? null;
  const org = paper.org ?? first?.affiliation ?? null;
  const restAuthors = authorRows.slice(1);
  // §9 venue 정본 우선 표시("NeurIPS 2017 · oral") — 정본 없으면 원문 문자열 폴백.
  const [venueRow] = paper.venueId
    ? await db.select({ shortName: venues.shortName, slug: venues.slug }).from(venues).where(eq(venues.id, paper.venueId))
    : [];
  // 수동 확정 후보(§9): 정본 없음 — 연결 액션용 기존 venues 목록(소규모 전량).
  const venueOptions = paper.venueId
    ? []
    : await db.select({ id: venues.id, shortName: venues.shortName }).from(venues).orderBy(venues.shortName);
  const venueDisplay = venueLabel({
    shortName: venueRow?.shortName ?? null,
    venueYear: paper.venueYear,
    venueNote: paper.venueNote,
    fallbackVenue: paper.venue,
  });
  // W1-A4: 출처는 렌즈(/library?venue=)로, 1저자는 서재 검색(/library?q=)으로 이동 가능한 링크 —
  //   허브가 막다른 표기가 되지 않게. 정본 없으면 원문 문자열이라 링크 대상이 없어 텍스트 유지.
  const venueNode = venueDisplay ? (
    venueRow?.slug ? (
      <Link href={`/library?venue=${encodeURIComponent(venueRow.slug)}`} style={{ color: "var(--link)", textDecoration: "none" }}>
        {venueDisplay}
      </Link>
    ) : (
      <span>{venueDisplay}</span>
    )
  ) : null;
  const firstNameNode = first ? (
    <Link href={`/library?q=${encodeURIComponent(first.name)}`} style={{ color: "inherit" }}>{first.name}</Link>
  ) : null;
  // 연도·출처·기관 꼬리 — 문자열 join에서 노드 배열로(출처 링크 삽입 위해). 구분자 " · " 유지.
  const metaTail: React.ReactNode[] = [];
  if (year) metaTail.push(<span key="year">{year}</span>);
  if (venueNode) metaTail.push(<span key="venue">{venueNode}</span>);
  if (org) metaTail.push(<span key="org">{org}</span>);
  const metaSuffix = metaTail.length > 0 ? (
    <>{metaTail.map((n, i) => <span key={i}>{i > 0 || first ? " · " : ""}{n}</span>)}</>
  ) : null;

  // 저자·메타 한 줄을 단일 노드로 조립(과거엔 인접 조건식 2개를 병렬로 놔 React가 배열 취급 →
  // 다저자 <details> 분기에서 "unique key" 경고가 났다. 단일 표현식으로 접어 근본 제거).
  const authorLine = first ? (
    restAuthors.length > 0 ? (
      <details style={{ display: "inline" }}>
        <summary style={{ display: "inline", cursor: "pointer", listStyle: "none" }}>
          {firstNameNode}
          <span style={{ color: "var(--link)", marginLeft: 4 }}>{`외 ${restAuthors.length}명`}</span>
          {metaSuffix}
        </summary>
        <span style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>
          {authorRows.map((a) => a.name).join(", ")}
        </span>
      </details>
    ) : (
      <span>{firstNameNode}{metaSuffix}</span>
    )
  ) : metaSuffix ? (
    <span>{metaSuffix}</span>
  ) : null;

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

  // 계량 스트립 노출 여부(개요 헤더에서 판단). (수용 곡선·citationYears는 07-17 철거.)
  const hasMetrics =
    paper.citationCount != null ||
    paper.influentialCitationCount != null ||
    paper.referenceCount != null;

  return (
    // 히어로 제거(사용자 피드백): 분할 워크스페이스가 페이지의 전부. 제목·저자·계량은 개요 탭 상단
    // 컴팩트 헤더로 이동했고, ← 서재·지도 점화는 ReaderSplit의 슬림 상단 바로 재배치됐다.
    <div>
      {/* W1 후속(#4): /wiki 봉인으로 소멸한 PDF 수동 첨부 구제 UI의 진입점을 허브로 이설 —
          fetch_pdf 영구 실패 논문의 유일한 수동 구제 통로(/api/papers/[id]/attach는 기존 그대로). */}
      {!paper.pdfPath && <AttachPdf paperId={id} />}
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
          // H-1d: 정리 노트 앵커를 PDF 원문에 상시 밑줄로 표시(섹션색). 노트 없으면 빈 배열.
          noteAnchors={note ? flattenNoteAnchors(note.sections as NoteSections) : []}
          tabs={
            <PaperTabs
              referenceCount={refs.length}
              // 라벨 수치 = 문맥 "문장" 수(07-17 사용자 — 그룹 수 21은 46.5k 피인용과 혼동됐다. 묶음은 화면 구조가 전달).
              citedByCount={citedByGroups.reduce((s, g) => s + g.sentences.length, 0)}
              highlightCount={highlightItems.length}
              suggestionCount={suggestions.taskLinks.length + suggestions.conceptLinks.length + suggestions.benchmarkLinks.length}
              exportData={{
                paperId: id,
                paperTitle: paper.title ?? null,
                initialHighlights: highlightItems,
                initialAnswers: answerItems,
              }}
              header={
                // 탭 바 위 고정 헤더(D-2r 후속: 개요 탭 안에서 승격 — 어느 탭에서도 문서 정체성이 보이게).
                // 제목·저자·연도/venue/org·계량·태스크/개념 칩·CWC 썸네일·TLDR·재시도.
                <div style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                  {/* 제목행 + 우측 CWC 썸네일(있으면). 썸네일은 로드 실패 시 스스로 숨는다. */}
                  <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h1 style={{ fontSize: 17, fontWeight: 700, margin: 0, color: "var(--text)", lineHeight: 1.35 }}>
                        {paper.title ?? "(제목 인식 중)"}
                      </h1>
                      {/* 저자 줄: 1저자 + 외 N명(details 서버 호환 펼침) · 연도 · venue · org */}
                      <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>
                        {authorLine}
                        {/* §9 수동 확정 — 정본 없는 논문만 연결 액션 노출(user 소스) */}
                        {!paper.venueId && <VenueConnect paperId={id} options={venueOptions} />}
                      </div>
                    </div>
                    {paper.thumbnailUrl && (
                      <HubThumbnail url={paper.thumbnailUrl} alt={paper.title ?? "썸네일"} />
                    )}
                  </div>

                  {/* 칩 3레인(C-2① — C-1④ "한 줄+구분자+개념 4개+K" 안을 레인 구조로 교체, 잔재 0):
                      Area 리드 칩(라벨 없음) → 분야 레인(라벨+칩, 실선) → 개념 레인(라벨+칩, 점선·전량).
                      사용자 피드백: 서로 다른 디자인으로 줄 바꿔 구분 + +K 숨김 폐지(전부 표시).
                      라벨은 terms.ts 단일 원천(tKo). provenance(cwc/note_auto)는 칩에 안 보임 —
                      title 툴팁 한 마디만(감사 표면 아님). */}
                  {(hub.paperArea || hub.taskChips.length > 0 || hub.conceptChips.length > 0 || hub.benchmarkChips.length > 0) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
                      {hub.paperArea && (
                        <Link
                          href={`/tasks?area=${hub.paperArea.slug}`}
                          title={`${hub.paperArea.name} 분야`}
                          aria-label={`${hub.paperArea.name} 분야`}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            alignSelf: "flex-start",
                            fontSize: 12,
                            padding: "6px 10px",
                            borderRadius: 999,
                            border: `1px solid ${hub.paperArea.hue}`,
                            background: "var(--surface)",
                            color: "var(--text)",
                            textDecoration: "none",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <span
                            aria-hidden
                            style={{ width: 7, height: 7, borderRadius: 999, background: hub.paperArea.hue, flex: "0 0 auto" }}
                          />
                          {hub.paperArea.name}
                        </Link>
                      )}
                      {hub.taskChips.length > 0 && (
                        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                          <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>
                            {tKo("fields")}
                          </span>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
                            {hub.taskChips.map((t) => {
                              // 교차분야 신호: 이 task의 Area가 논문 Area와 다를 때만 색점 유지 — defect ⓑ
                              // (task별 색점이 "논문 Area"로 오인됨) 해소의 핵심: 평소엔 무점, 다를 때만 예외.
                              const crossDomain = !!(hub.paperArea && t.areaSlug && t.areaSlug !== hub.paperArea.slug);
                              const unmapped = !t.areaSlug;
                              const title = unmapped ? "분야 미매핑" : crossDomain ? `${t.name} · ${t.areaName} 분야(교차)` : t.name;
                              return (
                                <Link
                                  key={t.taskId}
                                  href={`/tasks/${t.slug}`}
                                  title={title}
                                  aria-label={title}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 5,
                                    fontSize: 12,
                                    padding: "6px 10px",
                                    borderRadius: 999,
                                    border: "1px solid var(--border)",
                                    background: "var(--surface)",
                                    color: "var(--text)",
                                    textDecoration: "none",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {crossDomain && (
                                    <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: t.hue, flex: "0 0 auto" }} />
                                  )}
                                  {t.name}
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      {hub.conceptChips.length > 0 && (
                        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                          <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>
                            {tKo("concepts")}
                          </span>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
                            {hub.conceptChips.map((c) => (
                              <Link
                                key={c.methodId}
                                href={`/concepts/${c.slug}`}
                                title={`${c.name} · 개념`}
                                aria-label={`${c.name} · 개념`}
                                style={{
                                  fontSize: 12,
                                  padding: "6px 10px",
                                  borderRadius: 999,
                                  border: "1px dashed var(--border)",
                                  background: "transparent",
                                  color: "var(--muted)",
                                  textDecoration: "none",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {c.name}
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}
                      {/* 벤치마크 레인(벤치마크 플랜 Task 6) — 개념 레인 문법 그대로(라벨+점선 칩·전량),
                          목적지만 /benchmarks/<slug>. 라벨은 terms.ts 단일 원천(tKo). */}
                      {hub.benchmarkChips.length > 0 && (
                        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                          <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>
                            {tKo("benchmarks")}
                          </span>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
                            {hub.benchmarkChips.map((b) => (
                              <Link
                                key={b.benchmarkId}
                                href={`/benchmarks/${b.slug}`}
                                title={`${b.name} · 벤치마크`}
                                aria-label={`${b.name} · 벤치마크`}
                                style={{
                                  fontSize: 12,
                                  padding: "6px 10px",
                                  borderRadius: 999,
                                  border: "1px dashed var(--border)",
                                  background: "transparent",
                                  color: "var(--muted)",
                                  textDecoration: "none",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {b.name}
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 계량 스트립 (구 수용 곡선은 07-17 철거 — 연도 수집이 07-14 제외되며 레거시 잔재만 남았었다) */}
                  {hasMetrics && (
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 20, marginTop: 12 }}>
                      <MetricStrip
                        citationCount={paper.citationCount}
                        influentialCitationCount={paper.influentialCitationCount}
                        referenceCount={paper.referenceCount}
                      />
                    </div>
                  )}

                  {/* TL;DR 박스(S2 자동 요약) — 우리 리드 요약(h1-4 summary)이 있으면 중복이라 숨긴다
                      (사용자 07-24: "우리 요약이 따로 있잖아"). 노트 요약이 없는 논문에서만 S2가 유일 요약. */}
                  {paper.tldr && !noteSummary && (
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
                // 개요 탭(H-1 §5): 정리 노트(paper-tabs "예약석" 실현) 먼저, 기존 초록·자원 블록은
                // 그 아래 그대로 유지(노트 없으면 안내 한 줄만 — 기존 요소 삭제 금지).
                <>
                  {note ? (
                    <div style={{ marginBottom: 20 }}>
                      <NoteView title={paper.title ?? "(무제)"} sections={note.sections as NoteSections} model={note.model} effort={note.effort} createdAt={note.createdAt} />
                    </div>
                  ) : (
                    <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 14px" }}>
                      정리 노트 없음 — npm run notes:run으로 생성(H-1). 자동 트리거는 H-5.
                    </p>
                  )}
                  <div>
                  {/* S2 초록: 노트가 있으면 정리 노트가 개요의 본체이므로 접이식으로 내린다(사용자 07-23 —
                      "S2 개요는 따로 빼거나 옮겨도"). 노트가 없으면 초록이 유일 개요라 펼쳐서 노출. */}
                  {paper.abstract ? (
                    note ? (
                      <details style={{ marginBottom: 4 }}>
                        <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>S2 초록(원문 요약)</summary>
                        <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--muted)", margin: "6px 0 0", maxWidth: 760 }}>
                          {paper.abstract}
                        </p>
                      </details>
                    ) : (
                      <p style={{ fontSize: 15, lineHeight: 1.6, color: "var(--text)", margin: 0, maxWidth: 760 }}>
                        {paper.abstract}
                      </p>
                    )
                  ) : (
                    !note && <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>초록이 아직 없습니다.</p>
                  )}
                  <OverviewResources
                    officialRepos={hub.officialRepos}
                    communityRepos={hub.communityRepos}
                    artifacts={hub.artifacts}
                    // 벤치(07-17): evaluations 수확분(총수·값 포함) 우선 → leaderboard_ranks 파싱 →
                    //   대표값(bestRank) 순 폴백. 재수확 전 논문도 기존 정보는 계속 보인다.
                    benches={(() => {
                      const evals = Array.isArray(paper.benchEvals) ? (paper.benchEvals as BenchEval[]) : [];
                      if (evals.length > 0) return [...evals].sort((a, b) => a.rank - b.rank);
                      const parsed = parseLeaderboard(paper.leaderboardRanks).map((r) => ({
                        datasetId: null, taskId: null, dataset: r.dataset, datasetSlug: null, task: null, rank: r.rank,
                        metric: r.metric, value: null, model: null, additionalData: false, evaluatedOn: null,
                      }));
                      if (parsed.length > 0) return parsed;
                      return paper.bestRank != null
                        ? [{ datasetId: null, taskId: null, dataset: paper.benchmarkDataset, datasetSlug: null, task: null, rank: paper.bestRank, metric: paper.bestMetric, value: null, model: null, additionalData: false, evaluatedOn: null }]
                        : [];
                    })()}
                  />
                  </div>
                </>
              }
              relations={<RelationsTab paperId={id} relations={relations} />}
              references={refs.length > 0 ? <ReferencesTab paperId={id} rows={refs} /> : (
                <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>참고문헌이 아직 없습니다.</p>
              )}
              citedBy={<CitedByTab groups={citedByGroups} citationCount={paper.citationCount} />}
              highlights={
                // 신 모델(색점·문장·메모·페이지) 목록. 항목 클릭 → 리더 셸이 펼침 + scrollToPage
                // (상태를 셸이 소유). 목록은 서버 초기 스냅샷(카드/도색은 셸 내부 소유).
                // crossByHighlight: 주목 교차(세상의 인용 근접) — 행 배지+팝오버(E-4 §5).
                <HighlightJumpList items={highlightItems} crossByHighlight={crossByHighlight} />
              }
              suggestions={
                <PaperSuggestionsTab
                  taskLinks={suggestions.taskLinks}
                  conceptLinks={suggestions.conceptLinks}
                  benchmarkLinks={suggestions.benchmarkLinks}
                />
              }
            />
          }
        />
      </ReaderBridgeProvider>
    </div>
  );
}
