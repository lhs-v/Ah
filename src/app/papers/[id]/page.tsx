import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs, venues, paperNotes } from "@/db/schema";
import { ACTION, tKo } from "@/app/terms";
import { venueLabel, parseLeaderboard, metaSourceBadge, primarySourceBadge, entryBadge } from "@/app/display-helpers";
import VenueConnect from "./venue-connect";
import { listHighlights, listAnswersByPaper, type HighlightColor } from "@/highlights/service";
import { paperReferencesView } from "@/citations/references-view";
import RetryButton from "../../retry-button";
import { ReferencesTab } from "./references-tab";
import { RelationsTab } from "./relations-tab";
import { loadRelations } from "@/citations/relations-view";
import { loadPaperHubData, printedBasis, printedMismatchNote, type PaperHubData } from "./paper-hub-data";
import { loadPaperOrgs, orgLine } from "@/institutions/display";
import { loadPaperAfterwards, paperLaterHead, paperLaterLine, paperLaterPanel } from "@/institutions/afterwards";
import { EntityLaneChips } from "./entity-lane-chips";
import { InstitutionLane, type LaterLaneView } from "./institution-lane";
import {
  LATER_REFS, LaterProtoBar, PAPER_LATER_VARIANTS, ProtoRefTag, paperLaterStatus, parseLaterVariant, protoHref, type PaperLaterVariant,
} from "@/app/institutions/[slug]/later-proto";
import PrimaryTaskControl from "./primary-task-control";
import WhyNoteEdit from "./why-note-edit";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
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
import { PaperHeaderAction } from "./paper-next-action";
import { loadJourneyCardData } from "@/journey/card-data";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import { VisitBeacon } from "@/app/visit-beacon";
import { latestCaptureOf } from "@/capture/ledger";
import { FS, FS_BADGE, FS_READ, READ_LINE_H, READ_MEASURE_W } from "@/app/home/home-scale";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar } from "@/app/anchor-star";

// 하이라이트/코멘트가 실시간으로 변하므로 캐싱하지 않는다 (로드맵 설계 입력 #3의 의도적 결정)
export const dynamic = "force-dynamic";

export default async function PaperPage(props: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await props.params;
  const searchParams = props.searchParams ? await props.searchParams : {};
  const resume = searchParams.resume === "1";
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
    institutions: [],
    printed: { state: "unread", unassigned: 0, authorListMatches: null, s2Pending: false },
    officialRepos: [],
    communityRepos: [],
    artifacts: [],
  }));
  // 저자 소속 기록(2026-11-16 시안 — 기관 스펙 §16 "이후 소속" · afterwards.ts): 이 논문 첫 쪽에 없는 기관이 저자의 날짜 있는 기록(뒤 판 첫 쪽·
  //   각주·확인)에 있으면 펼치지 않아도 보이게 — 시안은 ?later=line(기본 · 레인 밑 한 줄)|chip(칩 줄 끝)|head(머리 저자 줄 꼬리)|off(지금),
  //   ?refs=1이면 요소 곁에 조사 번호. 고르면 고른 것만 남기고 나머지와 막대(later-proto)는 지운다. 읽기 실패는 조용히 없음(hub와 같은 catch 관례).
  const laterVariant: PaperLaterVariant = parseLaterVariant(searchParams.later, PAPER_LATER_VARIANTS, "line");
  const refsOn = searchParams.refs === "1";
  const afterwards = await loadPaperAfterwards(db, id).catch(() => null);
  const laterLine = afterwards ? paperLaterLine(afterwards) : null;
  const laterPanel = afterwards ? paperLaterPanel(afterwards) : null;
  const laterLane: LaterLaneView | undefined = laterLine && laterPanel && (laterVariant === "line" || laterVariant === "chip")
    ? { variant: laterVariant, ...laterLine, panel: laterPanel, refs: refsOn ? LATER_REFS[laterVariant] : null, panelRefs: refsOn ? LATER_REFS.panel : null }
    : undefined;
  const laterHead = afterwards && laterVariant === "head" ? paperLaterHead(afterwards) : null;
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
  // 피인용 탭(07-17 — 구 "세상의 밑줄" PDF 오버레이 대체): 인용 논문 단위 그룹 + 인용 문장.
  const citedByGroups = await loadCitedBy(db, id).catch(() => []);

  // 히어로 메타 파생 — 홈과 동일 문법: 1저자 · 연도 · venue · org
  const first = authorRows[0] ?? null;
  const year = paper.publicationDate?.slice(0, 7) ?? null;
  // 기관 = 이 논문의 기관 한 줄(institutions/display.ts — paper_institutions를 상위로 접은 첫 이름, 기관 스펙 §15). 지도 카드·서재 행·
  //   팔레트와 같은 규칙이고, 실제 표기는 아래 기관 칩이 보인다. 구 "papers.org → 1저자 소속" 사슬은 지웠다. 읽기 실패는 조용히 비운다
  //   (헤더 한 칸 때문에 페이지가 무너지지 않게 — hub·relations와 같은 catch 관례).
  const org = orgLine((await loadPaperOrgs(db, [id]).catch(() => null))?.get(id));
  // 저자 목록 어긋남 한 줄(§15.3 — 기관 레인 아래). 첫 쪽이 서재 저자 목록과 같다고 읽혔거나 아직 안 읽었으면 null.
  const mismatchNote = printedMismatchNote(hub.printed);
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
  // W1-A4: 출처는 렌즈(/library?venue=)로 이동 가능한 링크 — 허브가 막다른 표기가 되지 않게. 정본 없으면
  //   원문 문자열이라 링크 대상이 없어 텍스트 유지. 1저자는 저자 사이클(스펙 §9)부터 /authors/[slug](서재
  //   검색 링크는 그 페이지 헤더가 가진다) — ?from=/papers/<id>로 백링크가 허브로 복귀(W2-1).
  //   **저자 칩 레인은 두지 않는다**: 저자는 position 순서가 의미인 서지 축이지 집합형 분류 레인이 아니며
  //   이 저자 줄이 이미 그 자리다(paper-hub-data·EntityLaneChips·아래 래퍼 조건 무변 — 의식적 비적용).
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
    <Link href={withFrom(ENTITY_PAGE_HREF.author(first.slug), `/papers/${id}`)} style={{ color: "inherit" }}>{first.name}</Link>
  ) : null;
  // 연도·출처·기관 꼬리 — 문자열 join에서 노드 배열로(출처 링크 삽입 위해). 구분자 " · " 유지.
  const metaTail: React.ReactNode[] = [];
  if (year) metaTail.push(<span key="year">{year}</span>);
  if (venueNode) metaTail.push(<span key="venue">{venueNode}</span>);
  if (org) metaTail.push(<span key="org">{org}</span>);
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
  // 입장 배지(2026-10-19 사용자 결정 — 구 "대화에서" 배지의 일반화) — 이 논문이 서재에 어떤 경로로 들어왔나(papers.entry_via):
  // "시드(09-01)"·"PDF 업로드(10-19)"·"arXiv 입력"·"인용 빈틈 수집"·"대화에서(앱·10-19)"·"경로 미상". 서지 출처 배지와 같은 설명 배지다
  // (버튼 아님). 원장(paper_captures)은 대화 포착일 때만 읽는다(출처 낱말 — 앱·Code·웹). 원장 읽기 실패는 조용히 날짜만 —
  // 헤더 한 칸 때문에 페이지가 무너지지 않게(hub·relations와 같은 관례).
  const capture = paper.entryVia === "chat_capture" ? await latestCaptureOf(db, id).catch(() => null) : null;
  metaTail.push(
    <span key="entry-via" title="서재에 들어온 경로(papers.entry_via — 들어온 날의 기록이라 바뀌지 않는다)" style={{ color: "var(--muted)" }}>
      {entryBadge(paper, capture)}
    </span>,
  );
  // head 시안 — 머리 저자 줄 끝의 조용한 꼬리(사람 먼저 · 날짜·근거와 함께 — "Kingma, 2017년 1월 v9에 OpenAI"). 저자 줄은 다저자면 <summary>
  //   안이라 누름 요소를 겹치지 않는다(근거 펼친 칸은 line·chip 시안의 몫).
  if (laterHead) {
    metaTail.push(
      <span key="later-head" style={{ color: "var(--muted)" }}>
        {laterHead}
        <ProtoRefTag text={refsOn ? LATER_REFS.head : null} />
      </span>,
    );
  }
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
          {authorRows.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), `/papers/${id}`)} style={{ color: "inherit" }}>{a.name}</Link>
            </span>
          ))}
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

  const nextActionBase: Omit<PaperNextActionInput, "readingProgress"> = {
    paperId: id,
    paperStatus: paper.status,
    pdfPath: paper.pdfPath,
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

  return (
    // 히어로 제거(사용자 피드백): 분할 워크스페이스가 페이지의 전부. 제목·저자·계량은 개요 탭 상단
    // 컴팩트 헤더로 이동했고, ← 서재·지도 점화는 ReaderSplit의 슬림 상단 바로 재배치됐다.
    <div>
      {/* 방문 기록(스포트라이트 §7) — 리더와 정보 탭(개요 등)이 한 페이지라 루트에 한 번만 둔다(탭 전환으로 두 번 세지 않는다).
          그리는 것이 없어 리더 레이아웃에 영향이 없다. 탭 보임 2초 뒤 1회. */}
      <VisitBeacon kind="paper" id={paper.id} />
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
          resume={resume}
          // H-1d: 정리 노트 앵커를 PDF 원문에 상시 밑줄로 표시(섹션색). 노트 없으면 빈 배열.
          noteAnchors={note ? flattenNoteAnchors(note.sections as NoteSections) : []}
          tabs={
            <PaperTabs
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
                // 제목·저자·연도/venue/org·계량·태스크/개념 칩·CWC 썸네일·TLDR·재시도.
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
                      {/* 저자 줄: 1저자 + 외 N명(details 서버 호환 펼침) · 연도 · venue · org */}
                      <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 6 }}>
                        {authorLine}
                        {/* §9 수동 확정 — 정본 없는 논문만 연결 액션 노출(user 소스) */}
                        {!paper.venueId && <VenueConnect paperId={id} options={venueOptions} />}
                      </div>
                      {/* "왜 보는가" 한 줄(브리프 §5) — 업로드 독의 묶음 한 칸이 첫 입력이고
                          여기서 고친다. 비어 있으면 링크형 한 줄만(평시 침묵). */}
                      <WhyNoteEdit paperId={id} initial={paper.whyNote} />
                    </div>
                    {paper.thumbnailUrl && (
                      <HubThumbnail url={paper.thumbnailUrl} alt={paper.title ?? "썸네일"} />
                    )}
                  </div>

                  {/* 칩 3레인(C-2① — C-1④ "한 줄+구분자+개념 4개+K" 안을 레인 구조로 교체, 잔재 0):
                      앵커 리드 칩(라벨 없음 — 앵커 엔티티 페이지로) → 분야 레인(라벨+칩, 실선) → 개념 레인(라벨+칩, 점선·전량).
                      사용자 피드백: 서로 다른 디자인으로 줄 바꿔 구분 + +K 숨김 폐지(전부 표시).
                      라벨은 terms.ts 단일 원천(tKo). provenance(cwc/note_auto)는 칩에 안 보임 —
                      title 툴팁 한 마디만(감사 표면 아님). */}
                  {(hub.paperArea || hub.taskChips.length > 0 || hub.conceptChips.length > 0 || hub.benchmarkChips.length > 0 || hub.institutions.length > 0 || mismatchNote != null || laterLane != null) && (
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
                          여기 호출부 몫이고 컴포넌트는 표시만. 넷째 기관 레인은 칩이 펼침 버튼이라 InstitutionLane(아래)이 맡는다. */}
                      <EntityLaneChips
                        label={tKo("fields")}
                        href={ENTITY_PAGE_HREF.task}
                        from={`/papers/${id}`}
                        variant="solid"
                        items={hub.taskChips.map((t) => {
                          // 교차 신호: 이 task가 **다른** 앵커 자신일 때만 색점 — 평소엔 무점(defect ⓑ 해소 유지).
                          // 비교 키는 anchorId(R17). title도 교차 분기 전용 — 개념·벤치마크와 달리 접미가 없다(비대칭).
                          const crossDomain = !!(hub.paperArea && t.anchorId && t.anchorId !== hub.paperArea.anchorId);
                          // 주 태스크 근거 배지(§3) — primary 칩에만. 자동으로 정해진 배치라는 사실을
                          // 감추지 않는다(바꾸기·빼기는 바로 아래 PrimaryTaskControl).
                          const badge = t.isPrimary ? primarySourceBadge(t.source)?.label : undefined;
                          return {
                            key: t.taskId,
                            slug: t.slug,
                            name: t.name,
                            title: crossDomain ? `${t.name} · ${t.anchorName} 앵커(교차)` : t.name,
                            dot: crossDomain ? t.hue : undefined,
                            badge,
                          };
                        })}
                      />
                      {/* 주 태스크 바꾸기·자동 링크 빼기(브리프 §4) — 자동 결정이 틀렸을 때의
                          유일한 손잡이. 칩 바로 아래(틀린 것이 보이는 자리)에 둔다. */}
                      <PrimaryTaskControl
                        paperId={id}
                        items={hub.taskChips.map((t) => ({ taskId: t.taskId, name: t.name, isPrimary: t.isPrimary, source: t.source }))}
                      />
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
                      {/* 기관 레인(기관 후속 ① · 기관 스펙 §15) — 원천은 paper_institutions(재구축 파생 — 흡수처로 접힌 뒤)이고
                          그 재료는 논문 첫 쪽에 적힌 소속 하나다(DB만 읽는다 — 11-15 시험값 파일·?aff= 비교는 지웠다).
                          칩을 누르면 그 기관으로 묶인 이 논문 저자와 근거(첫 쪽 원문 · 어긋나는 S2 프로필 · 지금 소속)가 펼쳐진다.
                          칩은 실제 표기(Qwen Team)이고, 헤더 저자 줄의 기관은 같은 링크를 상위로 접은 한 줄(display.ts orgLine)이다 —
                          정본 링크는 펼친 칸이 맡는다. 레인 아래 기준 한 마디 = 첫 쪽 읽기 상태.
                          링크 0인 논문은 빈 레인 생략(현재 소속으로 메우지 않는다 — 시간 불일치).
                          later = 저자 소속 기록 시안(line·chip — 첫 쪽에 없는 기관을 날짜·누구·근거와 함께 · 같은 펼친 칸). */}
                      <InstitutionLane
                        label={tKo("institutions")}
                        from={`/papers/${id}`}
                        items={hub.institutions}
                        basis={printedBasis(hub.printed)}
                        later={laterLane}
                        nowRefs={refsOn ? LATER_REFS.footnote : null}
                      />
                      {/* 첫 쪽 저자가 서재 저자 목록과 다르게 읽혔다(§15.3 — S2가 다른 논문의 저자를 붙였을 때). 소속 읽기 잡이 s2_fetched_at을
                          비워 s2 잡이 곧 다시 받는다 — "다시 받는 중"은 그동안만 말한다(printedMismatchNote). 칩이 없어도 선다.
                          들여쓰기 42 = 레인 라벨 칸 34 + GAP.inner(레인 기준 줄과 같은 자리). */}
                      {mismatchNote && (
                        <div style={{ marginLeft: 42, fontSize: FS_BADGE, color: "var(--muted)" }}>{mismatchNote}</div>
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
                        <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>S2 초록(원문 요약)</summary>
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
                    !note && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>초록이 아직 없습니다.</p>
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
              citedBy={<CitedByTab groups={citedByGroups} citationCount={paper.citationCount} />}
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
      {/* 시안 막대(저자 소속 기록 — later-proto.tsx): 고르는 동안 늘 보인다. 고르면 막대와 나머지 시안을 지운다. */}
      <LaterProtoBar
        title="저자 소속 기록"
        options={PAPER_LATER_VARIANTS.map((v) => ({
          key: v,
          label: { line: "한 줄(기본)", chip: "칩", head: "머리", off: "끄기" }[v],
          href: protoHref(`/papers/${id}`, searchParams, { later: v }),
        }))}
        current={laterVariant}
        refsOn={refsOn}
        refsHref={protoHref(`/papers/${id}`, searchParams, { refs: refsOn ? null : "1" })}
        status={paperLaterStatus(afterwards)}
      />
    </div>
  );
}
