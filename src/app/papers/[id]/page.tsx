import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs, venues, paperNotes } from "@/db/schema";
import { ACTION, tKo } from "@/app/terms";
import { venueLabel, parseLeaderboard, metaSourceBadge, primarySourceBadge, entryLine } from "@/app/display-helpers";
import VenueConnect from "./venue-connect";
import { listHighlights, listAnswersByPaper, type HighlightColor } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import RetryButton from "../../retry-button";
import { ReferencesTab } from "./references-tab";
import { RelationsTab } from "./relations-tab";
import { loadRelations } from "@/citations/relations-view";
import { loadPaperHubData, type PaperHubData } from "./paper-hub-data";
import { loadPaperAuthorBlock, type PaperAuthorBlock } from "@/institutions/position-view";
import { TASK_MANAGE, authorCountText, ymText } from "@/institutions/position-words";
import { EntityLaneChips } from "./entity-lane-chips";
import { PaperAuthorBlockView } from "./paper-author-block";
import PrimaryTaskControl from "./primary-task-control";
import WhyNoteEdit from "./why-note-edit";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { ensureCrossFor, crossHitsByHighlight, type CrossHit } from "@/insights/cross-attention";
import { loadCitedBy, type CitedByView } from "@/citations/reception-view";
import { S2_CITATIONS_PAGE } from "@/ingest/semantic-scholar";
import { parsePaperTab } from "@/papers/tabs";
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
import { VIEWER_COLLAPSED_COOKIE, isViewerCollapsed } from "./viewer-pref";
import { AttachPdf } from "./attach-pdf";
import { NoPdfNotice } from "./no-pdf-notice";
import { BIBLIO_ONLY_NOTE_EMPTY, isBibliographyOnly } from "@/papers/no-pdf";
import type { HighlightRow, AnswerRow } from "./annotation-layer";
import type { HighlightRects } from "@/viewer/annotations";
import { PaperHeaderAction } from "./paper-next-action";
import { loadJourneyCardData } from "@/journey/card-data";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import { VisitBeacon } from "@/app/visit-beacon";
import { latestCaptureOf } from "@/capture/ledger";
import { CHIP_MIN_H, FS, FS_BADGE, FS_READ, READ_LINE_H, READ_MEASURE_W } from "@/app/home/home-scale";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar } from "@/app/anchor-star";

// 하이라이트/코멘트가 실시간으로 변하므로 캐싱하지 않는다 (로드맵 설계 입력 #3의 의도적 결정)
export const dynamic = "force-dynamic";

export default async function PaperPage(props: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await props.params;
  const searchParams = props.searchParams ? await props.searchParams : {};
  const resume = searchParams.resume === "1";
  // 원문 접힘의 서버 사본(쿠키 — viewer-pref.ts): 접어 둔 사용자도 첫 그림부터 접힌 채(수화 뒤 펼침 → 접힘으로 튀지 않게 · 정본은 브라우저 저장소).
  const viewerCollapsed = isViewerCollapsed((await cookies()).get(VIEWER_COLLAPSED_COOKIE)?.value);
  const [paper] = await db.select().from(papers).where(eq(papers.id, id)).catch(() => []);
  if (!paper) notFound();
  const authorRows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name })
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
  // 허브 헤더·개요 자원(태스크·개념·기관 칩·저장소·아티팩트) — 논문 1편 스코프 단순 조회.
  const hub = await loadPaperHubData(db, id).catch((): PaperHubData => ({
    taskChips: [],
    paperArea: null,
    conceptChips: [],
    benchmarkChips: [],
    printed: { state: "unread", unassigned: 0, authorListMatches: null, s2Pending: false },
    officialRepos: [],
    communityRepos: [],
    artifacts: [],
  }));
  // 저자 블록(기관 스펙 §17.4 논문 — 자리 줄 · 출처 보이기 B "사람 미리보기", 2026-11-18 사용자 결정): 저자 순서대로 `이름 · 그때 소속 · 길` — 길을
  //   누르면 그 사람의 소속 이력과 줄마다의 출처(사람 카드). 재료는 자리 한 벌(positions.ts §16.6) 하나 — 옛 기관 칩 레인·"논문 첫 쪽에 적힌 소속"
  //   기준 줄·뒤 기록 줄·메타 줄 기관 꼬리와 ?later= · ?src= 시안을 이 블록이 대신한다.
  //   읽기 실패는 조용히 빈 블록(hub와 같은 catch 관례 — 머리 한 칸 때문에 페이지가 무너지지 않게).
  const authorBlock = await loadPaperAuthorBlock(db, id, {
    state: hub.printed.state, mismatch: hub.printed.authorListMatches === false, refetching: hub.printed.s2Pending,
  }).catch((): PaperAuthorBlock | null => null);
  // 관계 탭(유래·파급 Top5+문맥·미니 계보) — Task 7.
  const relations = await loadRelations(db, id).catch(() => ({ origins: [], impacts: [] }));
  // 여정 카드(§6.2) — 헤더 한 자리의 주인을 정하는 **1방** 조회. 실패는 조용히 null(배지로 폴백) —
  // 헤더 한 줄 때문에 논문 페이지 전체가 무너지지 않게 한다(hub·relations와 같은 catch 관례).
  const journeyCard = await loadJourneyCardData(db, id).catch(() => null);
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
  // 피인용 탭(07-17 — 구 "세상의 밑줄" PDF 오버레이 대체): 인용 논문 단위 그룹 + 인용 문장 + 받은 시각(머리말 — 2026-11-26).
  const citedBy = await loadCitedBy(db, id).catch((): CitedByView => ({ groups: [], fetchedAt: null }));
  const citedByGroups = citedBy.groups;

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
  // W1-A4: 출처는 렌즈(/library?venue=)로 이동 가능한 링크 — 허브가 막다른 표기가 되지 않게. 정본 없으면 원문 문자열이라 텍스트 유지.
  const venueNode = venueDisplay ? (
    venueRow?.slug ? (
      <Link href={`/library?venue=${encodeURIComponent(venueRow.slug)}`} style={{ color: "var(--link)", textDecoration: "none" }}>
        {venueDisplay}
      </Link>
    ) : (
      <span>{venueDisplay}</span>
    )
  ) : null;
  // 메타 줄(기관 스펙 §17.4) — `2014년 12월 · ICLR 2015 · 저자 2명`. 기관 꼬리·1저자·"외 N명"은 없다 — 사람과 그때 소속은 바로 아래 저자 블록
  //   (자리 줄)이 저자 순서대로 맡는다(옛 1저자 링크 + 외 N명 펼침 · display.ts 기관 한 줄 꼬리는 그 블록으로 합쳤다).
  const metaTail: React.ReactNode[] = [];
  if (paper.publicationDate && /^\d{4}/.test(paper.publicationDate)) metaTail.push(<span key="date">{ymText(paper.publicationDate.slice(0, 7))}</span>);
  if (venueNode) metaTail.push(<span key="venue">{venueNode}</span>);
  if (authorRows.length > 0) metaTail.push(<span key="authors">{authorCountText(authorRows.length)}</span>);
  // 서지 출처 배지(2026-09-20 폴백 사슬) — S2 밖 경로(arxiv_api·pdf_only)일 때만. 버튼이 아니라
  // 설명이다: 계량·venue가 비어 있는 이유(arXiv 서지)이거나 제목이 추정값이라는 경고(pdf_only).
  const metaBadge = metaSourceBadge(paper.metaSource);
  if (metaBadge) {
    metaTail.push(
      <span
        key="meta-source"
        title="서지가 어느 경로로 붙었는지(papers.meta_source — 들어온 경로의 기록이라 바뀌지 않는다)"
        style={{ color: metaBadge.tone === "gold" ? "var(--accent-gold)" : "var(--muted)" }}
      >
        {metaBadge.label}
      </span>,
    );
  }
  // 들임 줄(2026-10-19 입장 배지 → 2026-11-18 쉬운 말, 기관 스펙 §17.1) — 이 논문이 언제 어떤 길로 서재에 들어왔나(papers.entry_via):
  // `2026년 9월 20일 서재에 들임` · `… PDF로 서재에 들임` · `… 앱 대화에서 서재에 들임`(옛 "시드(09-20)"는 내부 말 · 해 없는 날짜). 설명이지 버튼이
  // 아니다. 원장(paper_captures)은 대화 포착일 때만 읽는다(출처 낱말 — 앱·Code·웹). 원장 읽기 실패는 조용히 "대화에서"만 —
  // 헤더 한 칸 때문에 페이지가 무너지지 않게(hub·relations와 같은 관례).
  const capture = paper.entryVia === "chat_capture" ? await latestCaptureOf(db, id).catch(() => null) : null;
  metaTail.push(
    <span key="entry-via" style={{ color: "var(--muted)" }}>
      {entryLine(paper, capture)}
    </span>,
  );
  // 칸마다 inline-block — 좁은 폭에서 한 칸("2026년 9월 20일 서재에 들임")이 통째로 다음 줄로 간다(칸 안 낱말 사이에서 끊기지 않게).
  const metaLine = <>{metaTail.map((n, i) => <span key={i}>{i > 0 ? " · " : ""}<span style={{ display: "inline-block" }}>{n}</span></span>)}</>;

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

  const nextActionBase: Omit<PaperNextActionInput, "readingProgress"> = {
    paperId: id,
    paperStatus: paper.status,
    pdfPath: paper.pdfPath,
    noPdfReason: paper.noPdfReason,
    // 여정 단계 입력(여정 §3.1) — 분류·정리 단계 폐지 뒤로 재료는 서지 경로·확인 시각뿐이다.
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
    highlightCount: highlightItems.length,
    // 노트 "행"이 아니라 **요약 절이 실재하는 노트**만 노트 단계로 보낸다(리뷰 라운드 2) —
    // noteSummary는 위에서 note-view와 같은 getNoteSummary로 이미 판정해 둔 값이다.
    hasNoteSummary: noteSummary != null,
    from: `/papers/${id}`,
  };
  const initialNextAction = getPaperNextAction({ ...nextActionBase, readingProgress: null });
  // 서지만 있는 논문(2026-11-25 — 공개 PDF를 얻지 못해 본문이 없다, src/papers/no-pdf.ts 한 술어): 원문 칸을 열지 않고(열 PDF가 없다 — 리더가 오류를 그린다)
  // 머리에 까닭·PDF를 구할 곳·올리는 칸 한 덩어리(NoPdfNotice). 정리 노트·초록의 빈 상태도 "기다리는 중"이 아니라 그 까닭을 말한다.
  const biblioOnly = isBibliographyOnly(paper);

  return (
    // 히어로 제거(사용자 피드백): 분할 워크스페이스가 페이지의 전부. 제목·저자·계량은 개요 탭 상단
    // 컴팩트 헤더로 이동했고, ← 서재·지도 점화는 ReaderSplit의 슬림 상단 바로 재배치됐다.
    <div>
      {/* 방문 기록(스포트라이트 §7) — 리더와 정보 탭(개요 등)이 한 페이지라 루트에 한 번만 둔다(탭 전환으로 두 번 세지 않는다).
          그리는 것이 없어 리더 레이아웃에 영향이 없다. 탭 보임 2초 뒤 1회. */}
      <VisitBeacon kind="paper" id={paper.id} />
      {/* W1 후속(#4): /wiki 봉인으로 소멸한 PDF 수동 첨부 구제 UI의 진입점을 허브로 이설 —
          fetch_pdf 영구 실패 논문의 유일한 수동 구제 통로(/api/papers/[id]/attach는 기존 그대로). */}
      {!paper.pdfPath && !biblioOnly && <AttachPdf paperId={id} />}
      {/* ── 분할 워크스페이스(사용자 피드백) ──────────────────────
          좌 50% 원문(리더 2.0) · 우 50% 기능 공간(정보 탭 — D-2c 위키 합류 예정). 슬림 상단 바 +
          분할이 sticky로 화면을 채운다. 접힘 소유·점프 브리지는 ReaderSplit/셸이 가지며, 하이라이트
          탭이 형제로 브리지를 소비하므로 공용 조상 프로바이더로 감싼다.
          정보 탭은 서버에서 조립해 tabs prop으로 넘긴다(page.tsx는 서버 컴포넌트 — 접힘 state 불가). */}
      <ReaderBridgeProvider>
        <ReaderSplit
          paperId={id}
          viewerCollapsed={viewerCollapsed}
          reader={!biblioOnly}
          paperTitle={paper.title ?? null}
          initialHighlights={highlightItems}
          initialAnswers={answerItems}
          resume={resume}
          // H-1d: 정리 노트 앵커를 PDF 원문에 상시 밑줄로 표시(섹션색). 노트 없으면 빈 배열.
          noteAnchors={note ? flattenNoteAnchors(note.sections as NoteSections) : []}
          tabs={
            <PaperTabs
              initialTab={parsePaperTab(searchParams.tab)}
              referenceCount={refs.length}
              // 라벨 수치 = 문맥 "문장" 수(07-17 사용자 — 그룹 수 21은 46.5k 피인용과 혼동됐다. 묶음은 화면 구조가 전달).
              citedByCount={citedByGroups.reduce((s, g) => s + g.sentences.length, 0)}
              highlightCount={highlightItems.length}
              exportData={{
                paperId: id,
                paperTitle: paper.title ?? null,
                initialHighlights: highlightItems,
                initialAnswers: answerItems,
              }}
              header={
                // 탭 바 위 고정 헤더(D-2r 후속: 개요 탭 안에서 승격 — 어느 탭에서도 문서 정체성이 보이게).
                // 제목 → 메타 줄 → 저자 블록(자리 줄) → 왜 보는가 → 앵커·태스크·개념·벤치마크 레인 → 계량(기관 스펙 §17.4 논문).
                <div style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid var(--border)" }}>
                  <PaperHeaderAction
                    journeyCard={journeyCard}
                    base={nextActionBase}
                    initialAction={initialNextAction}
                    from={`/papers/${id}`}
                  />
                  {/* 제목행 + 우측 CWC 썸네일(있으면). 썸네일은 로드 실패 시 스스로 숨는다. */}
                  <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h1 style={{ fontSize: FS[1], fontWeight: 700, margin: 0, color: "var(--text)", lineHeight: 1.35 }}>
                        {paper.title ?? "(제목 인식 중)"}
                      </h1>
                      {/* 메타 줄: 날짜 · 학회 · 저자 수 · 서지 출처 · 들임 줄(§17.4 — 기관 꼬리 없음). 좁은 폭에서 낱말 중간("들|임")이 끊기지 않게 keep-all */}
                      <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 6, wordBreak: "keep-all" }}>
                        {metaLine}
                        {/* §9 수동 확정 — 정본 없는 논문만 연결 액션 노출(user 소스) */}
                        {!paper.venueId && <VenueConnect paperId={id} options={venueOptions} />}
                      </div>
                      {biblioOnly && paper.noPdfReason && (
                        <NoPdfNotice paperId={id} reason={paper.noPdfReason} at={paper.noPdfAt} openAccessPdfUrl={paper.openAccessPdfUrl} doi={paper.doi} />
                      )}
                    </div>
                    {paper.thumbnailUrl && (
                      <HubThumbnail url={paper.thumbnailUrl} alt={paper.title ?? "썸네일"} />
                    )}
                  </div>
                  {/* 저자 블록(§17.4) — 저자 순서대로 자리 줄(길을 누르면 사람 카드). 기관 칩 레인·기준 줄·뒤 기록 줄·메타 줄 기관 꼬리를 대신한다. */}
                  {authorBlock && <PaperAuthorBlockView block={authorBlock} from={`/papers/${id}`} />}
                  {/* "왜 보는가" 한 줄(브리프 §5) — 업로드 독의 묶음 한 칸이 첫 입력이고
                      여기서 고친다. 비어 있으면 링크형 한 줄만(평시 침묵). */}
                  <WhyNoteEdit paperId={id} initial={paper.whyNote} />

                  {/* 칩 3레인(C-2① — C-1④ "한 줄+구분자+개념 4개+K" 안을 레인 구조로 교체, 잔재 0):
                      앵커 리드 칩(라벨 없음 — 앵커 엔티티 페이지로) → 분야 레인(라벨+칩, 실선) → 개념 레인(라벨+칩, 점선·전량).
                      사용자 피드백: 서로 다른 디자인으로 줄 바꿔 구분 + +K 숨김 폐지(전부 표시).
                      라벨은 terms.ts 단일 원천(tKo). provenance(cwc/note_auto)는 칩에 안 보임 —
                      title 툴팁 한 마디만(감사 표면 아님). */}
                  {(hub.paperArea || hub.taskChips.length > 0 || hub.conceptChips.length > 0 || hub.benchmarkChips.length > 0) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
                      {hub.paperArea && (
                        <Link
                          href={withFrom(ENTITY_PAGE_HREF[hub.paperArea.kind](hub.paperArea.slug), `/papers/${id}`)}
                          title={`${hub.paperArea.name} 앵커`}
                          aria-label={`${hub.paperArea.name} 앵커`}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            alignSelf: "flex-start",
                            fontSize: FS[0],
                            padding: "6px 10px",
                            borderRadius: 999,
                            border: `1px solid ${anchorInks(hub.paperArea.hue).mid}`,
                            background: "var(--surface)",
                            color: "var(--text)",
                            textDecoration: "none",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <AnchorStar hue={hub.paperArea.hue} size={7} />
                          {hub.paperArea.name}
                        </Link>
                      )}
                      {/* 3레인은 EntityLaneChips 한 벌(E-Task 4 · 스펙 §5) — 라벨(tKo)·href 빌더
                          (ENTITY_PAGE_HREF)·항목만 다르다. 데이터 로직(교차분야 판별·title 조립)은
                          여기 호출부 몫이고 컴포넌트는 표시만. 기관은 레인이 아니라 위 저자 블록(자리 줄)이 사람과 함께 보인다(§17.4). */}
                      <EntityLaneChips
                        label={tKo("fields")}
                        href={ENTITY_PAGE_HREF.task}
                        from={`/papers/${id}`}
                        variant="solid"
                        items={hub.taskChips.map((t) => {
                          // 교차 신호: 이 task가 **다른** 앵커 자신일 때만 색점 — 평소엔 무점(defect ⓑ 해소 유지).
                          // 비교 키는 anchorId(R17). title도 교차 분기 전용 — 개념·벤치마크와 달리 접미가 없다(비대칭).
                          const crossDomain = !!(hub.paperArea && t.anchorId && t.anchorId !== hub.paperArea.anchorId);
                          return {
                            key: t.taskId,
                            slug: t.slug,
                            name: t.name,
                            title: crossDomain ? `${t.name} · ${t.anchorName} 앵커(교차)` : t.name,
                            dot: crossDomain ? t.hue : undefined,
                          };
                        })}
                      />
                      {/* 태스크 고치기(2026-11-18 — 읽는 머리에서 관리를 걷는다, 사용자 11-18): 주 태스크를 누가 정했나(쉬운 말)와 바꾸기·자동 링크
                          빼기(브리프 §4 — 자동 결정이 틀렸을 때의 유일한 손잡이)를 작은 접힘 하나에. 기본은 닫힘 · 칩은 그대로. */}
                      {hub.taskChips.length > 0 && (
                        <details style={{ marginLeft: 42, fontSize: FS_BADGE, color: "var(--muted)" }}>
                          <summary className="pl-manage" style={{ display: "inline-flex", alignItems: "center", minHeight: CHIP_MIN_H, cursor: "pointer", color: "var(--link)" }}>{TASK_MANAGE}</summary>
                          <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 6 }}>
                            {(() => {
                              const primary = hub.taskChips.find((t) => t.isPrimary);
                              const how = primary ? primarySourceBadge(primary.source)?.label : undefined;
                              return primary && how ? <span>{`주 태스크 ${primary.name} — ${how}`}</span> : null;
                            })()}
                            <PrimaryTaskControl
                              paperId={id}
                              items={hub.taskChips.map((t) => ({ taskId: t.taskId, name: t.name, isPrimary: t.isPrimary, source: t.source }))}
                            />
                          </div>
                        </details>
                      )}
                      <EntityLaneChips
                        label={tKo("concepts")}
                        href={ENTITY_PAGE_HREF.method}
                        from={`/papers/${id}`}
                        variant="dashed"
                        items={hub.conceptChips.map((c) => ({ key: c.methodId, slug: c.slug, name: c.name, title: `${c.name} · 개념` }))}
                      />
                      {/* 벤치마크 레인(벤치마크 플랜 Task 6) — 개념 레인 문법 그대로(라벨+점선 칩·전량),
                          목적지만 /benchmarks/<slug>. 라벨은 terms.ts 단일 원천(tKo). */}
                      <EntityLaneChips
                        label={tKo("benchmarks")}
                        href={ENTITY_PAGE_HREF.benchmark}
                        from={`/papers/${id}`}
                        variant="dashed"
                        items={hub.benchmarkChips.map((b) => ({ key: b.benchmarkId, slug: b.slug, name: b.name, title: `${b.name} · 벤치마크` }))}
                      />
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
                      <div style={{ fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.5 }}>TL;DR</div>
                      <div style={{ fontSize: FS[0], color: "var(--text)", marginTop: 2, lineHeight: 1.5 }}>{paper.tldr}</div>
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
                  ) : biblioOnly ? (
                    // 서지만 있는 논문 — 노트 잡을 기다리는 것이 아니다(본문이 없어 만들지 않는다). PDF를 올리면 만든다(머리 알림의 칸).
                    <p data-no-pdf-note="" style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 14px" }}>{BIBLIO_ONLY_NOTE_EMPTY}</p>
                  ) : (
                    <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 14px" }}>
                      {/* 감사 B5 A104: 구 "npm run notes:run…(H-1)·H-5" — CLI 노출에 내용도 낡았다(노트 잡이 이미 자동으로 돈다). */}
                      정리 노트 없음 — 노트 생성은 {ACTION.autoHandled}(정리 노트 잡 ·{" "}
                      <Link href="/status/jobs" style={{ color: "var(--link)" }}>잡 관리</Link>).
                    </p>
                  )}
                  <div>
                  {/* S2 초록: 노트가 있으면 정리 노트가 개요의 본체이므로 접이식으로 내린다(사용자 07-23 —
                      "S2 개요는 따로 빼거나 옮겨도"). 노트가 없으면 초록이 유일 개요라 펼쳐서 노출. */}
                  {paper.abstract ? (
                    note ? (
                      <details style={{ marginBottom: 4 }}>
                        <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>Semantic Scholar 초록(원문 요약)</summary>
                        {/* 초록은 깊이 읽기 문단(4묶음) — 글 열 READ_MEASURE_W 640 · FS_READ 15 · READ_LINE_H 1.7(640/15 ≈ 한글 42.7자, WCAG 1.4.8 CJK 40). 옛 760·14/15·1.6. */}
                        <p style={{ fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--muted)", margin: "6px 0 0", maxWidth: READ_MEASURE_W }}>
                          {paper.abstract}
                        </p>
                      </details>
                    ) : (
                      <p style={{ fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--text)", margin: 0, maxWidth: READ_MEASURE_W }}>
                        {paper.abstract}
                      </p>
                    )
                  ) : (
                    !note && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{biblioOnly ? "초록 없음 — Semantic Scholar 서지에 초록이 없습니다." : "초록이 아직 없습니다."}</p>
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
              references={refs.length > 0 ? <ReferencesTab rows={refs} fromPath={`/papers/${id}`} /> : (
                <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>참고문헌이 아직 없습니다.</p>
              )}
              citedBy={<CitedByTab groups={citedByGroups} citationCount={paper.citationCount} fetchedAt={citedBy.fetchedAt} citingWindow={S2_CITATIONS_PAGE} />}
              highlights={
                // 신 모델(색점·문장·메모·페이지) 목록. 항목 클릭 → 리더 셸이 펼침 + scrollToPage
                // (상태를 셸이 소유). 목록은 서버 초기 스냅샷(카드/도색은 셸 내부 소유).
                // crossByHighlight: 주목 교차(세상의 인용 근접) — 행 배지+팝오버(E-4 §5).
                <HighlightJumpList items={highlightItems} crossByHighlight={crossByHighlight} />
              }
            />
          }
        />
      </ReaderBridgeProvider>
    </div>
  );
}
