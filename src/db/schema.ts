import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, date, integer, uuid, jsonb, primaryKey, check, boolean, doublePrecision, real, unique, index, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
// 잡 id·상태 어휘 정본(실행 구조 리뉴얼 §2·§5). 상대 경로인 이유: drizzle-kit이 이 파일을 번들할 때 `@/` 별칭을 풀지 못한다.
import { JOB_IDS, JOB_RUN_NAMES, JOB_STATUSES } from "../jobs/ids";
import { CODEX_MODELS, LLM_PROVIDERS } from "../jobs/llm-vocab";
// 호출 종류 id 정본(호출 종류 설계 §3). 상대 경로인 이유는 위 ../jobs/ids와 같다(drizzle-kit이 `@/`를 못 푼다).
import { CALL_KIND_IDS } from "../jobs/call-kind-ids";
// 앵커 종류 어휘 정본(앵커 묶음 §2). 상대 경로인 이유는 위 ../jobs/ids와 같다(drizzle-kit이 `@/`를 못 푼다).
import { ANCHOR_KINDS } from "../anchors/vocab";
// 스포트라이트 어휘·형 정본(홈 재설계 §2). 상대 경로인 이유는 위 ../jobs/ids와 같다(drizzle-kit이 `@/`를 못 푼다). types는 타입만 —
// 번들에서 지워진다.
import { CARD_STATUSES, FAMILIES, KIND_IDS, SUBJECT_KINDS } from "../spotlight/kinds";
import type { CardFactors, CardPayload } from "../spotlight/types";
// 대화 포착 어휘(2026-10-19 MCP 커넥터 포착 §4-5). 상대 경로인 이유는 위 ../jobs/ids와 같다.
import { CAPTURE_RESOLVED_BY, CAPTURE_SURFACES, type CaptureS2Record } from "../capture/vocab";
// 서지만 있는 논문 어휘(2026-11-25 — 공개 PDF를 얻지 못한 까닭). 상대 경로인 이유는 위 ../jobs/ids와 같다.
import { NO_PDF_REASONS } from "../papers/no-pdf";
import { PAPER_TABS } from "../papers/tabs";
// 추천 어휘·형(2026-10-21 추천 스펙 §2·§3). 상대 경로인 이유는 위 ../jobs/ids와 같다. types는 타입만 — 번들에서 지워진다.
import { RECOMMEND_ACTIONS, RECOMMEND_EXCLUDED, RECOMMEND_SLOTS, RECOMMEND_TRIGGERS } from "../recommend/vocab";
import type { CandidateSources, InterestProfile, LlmHint, PickComponents, ProfileSnapshot } from "../recommend/types";

/** 메타데이터 해소 경로(인박스 여정 스펙 §3.2·§4.B) — metadata 스텝이 papers.meta_source에 기록한다.
 *  S2 경로 3종: arxiv_id = findArxivId 직접 경로(무음) · title_match = guessTitle 제목 검색 경로
 *  (도착 확인 카드 대상) · manual = 사람이 준 arXiv ID 힌트 경로.
 *  S2 밖 폴백 2종(2026-09-20 — resolve.ts 사슬 2·3단, 사람에게 묻지 않고 **배지만** 단다):
 *  arxiv_api = S2가 모르는 논문을 arXiv Atom API로 붙인 경로(계량·venue 없음 — s2 잡의
 *  fillS2ForFallbackPapers가 나중에 채운다) · pdf_only = 첫 페이지에서 제목만 추정한 경로(서지 미확인).
 *  null = 확인 불필요(구 데이터·중복 흡수).
 *  s2_id = 수집 입구가 이미 아는 S2 논문(S2 id, 없으면 DOI)을 그대로 물은 경로(2026-11-25 — arXiv ID 없는 수집·포착 논문, 무음·확인 불필요:
 *  S2가 준 신원이다 — 본문이 없어도 서지가 붙는다, resolve.ts 0단). 제목 검색을 타지 않으므로 도착 확인 카드가 서지 않는다.
 *  텍스트 enum이라 값 추가에 DDL(마이그레이션)이 없다 — 표시 문구는 app/display-helpers.ts
 *  metaSourceBadge 한 곳뿐이고, 단계 판정(journey/stage.ts)은 title_match만 본다. */
export const META_SOURCES = ["arxiv_id", "title_match", "manual", "arxiv_api", "pdf_only", "s2_id"] as const;
export type MetaSource = (typeof META_SOURCES)[number];

/** 입장 경로(2026-10-19 사용자 결정 — papers.entry_via·0068): 논문이 서재에 **어떤 경로로** 들어왔나. kind(uploaded/external)는
 *  출처의 두 갈래뿐이라 시드·업로드 독 arXiv·인용 빈틈 "+ 수집"·대화 포착이 전부 external로 같았다 — 그 색인 한 칸.
 *  seed = 코퍼스 시드(seedCorpus) · dock_pdf = 업로드 독 PDF(createPaperFromUpload) · dock_arxiv = 업로드 독 arXiv 입력
 *  (POST /api/papers/arxiv) · gap_collect = 인용 빈틈·그래프 "+ 수집"(collectPaper) · chat_capture = 대화 포착(src/capture/*)
 *  · recommend = 추천 묶음의 "+ 수집"(collectPaper entry recommend — 2026-10-21 추천 스펙 §4, 백필 없음).
 *  쓰는 곳은 논문 **생성** 경로뿐이고(기존 행은 덮지 않는다), 전수는 트립와이어 tests/corpus/entry-via.test.ts가 지킨다.
 *  경로별 원장(paper_captures 등)은 그대로 두고 이 칸은 색인이다. 텍스트 enum이라 값 추가에 DDL이 없다 — 표시 문구는
 *  app/display-helpers.ts entryBadge 한 곳. null = 경로 미상(기본값을 두지 않는다 — 기본값은 새 행의 경로를 속인다). */
export const ENTRY_VIAS = ["seed", "dock_pdf", "dock_arxiv", "gap_collect", "chat_capture", "recommend"] as const;
export type EntryVia = (typeof ENTRY_VIAS)[number];

/** 입장의 행위자(papers.entry_by·0068) — user = 사람이 화면에서 · agent = 대화의 Claude(MCP 포착) · job = 잡·부팅 시드. null = 미상. */
export const ENTRY_BYS = ["user", "agent", "job"] as const;
export type EntryBy = (typeof ENTRY_BYS)[number];

/** LLM 출처 확인의 답(papers.venue_check — 인박스 스펙 §7 verify.venue). 쓰는 곳: 검증기 인입(src/verify/venue/apply.ts)·
 *  사람의 LLM 지정 해제(src/ingest/venues.ts unassignVenueByUser — overruled). url = 근거 URL(assigned는 실측을 통과한 것만 —
 *  실패하면 unsure로 강등되고 그 URL이 사유와 함께 남는다). createdVenue = 그 지정이 출처 행을 새로 만들었다(해제 뒤 빈 출처면 지운다). */
export type VenueCheck = {
  verdict: "assigned" | "unpublished" | "unsure";
  reason: string;
  url?: string;
  overruled?: boolean;
  createdVenue?: boolean;
  /** 판정 때의 원문 출처 문자열(papers.venue, 앞뒤 공백 걷음) — 미연결 후보의 원문이 바뀌면 LLM이 다시 본다(src/ops/venue-awaiting.ts). */
  venueText?: string;
  /** 연속 "출처 없음"(unpublished) 답 횟수 — unpublished 답에만 싣는다(다른 답이 끼면 끊긴다). 없는 옛 unpublished 기록은 1로 읽는다
   *  (src/ops/venue-awaiting.ts venueUnpublishedStreak — 재확인 중단 판정). */
  unpublishedStreak?: number;
  /** 실린 해 물음(출처는 있는데 실린 해가 없는 논문 — venue-awaiting "yearless", 2026-11-19)의 답이면 그때 물은 출처 id. 같은 출처는
   *  다시 묻지 않는다(지금 papers.venue_id와 같으면 답한 것). 다른 갈래의 답에는 없다. */
  yearFor?: string;
  /** 실린 해 물음에서 LLM이 출처·비고는 그대로 두고 실린 해만 채웠다 — 인박스 LLM 지정 목록이 "실린 해를 채움"으로 읽고, 취소는 해만 거둔다. */
  yearOnly?: boolean;
  /** 실린 해 물음에서 LLM이 쓰기 전의 원천·비고(출처는 yearFor) — LLM 지정 취소(unassignVenueByUser)가 그 상태로 되돌린다. */
  prior?: { source: string | null; note: string | null };
};

export const papers = pgTable("papers", {
  id: uuid("id").primaryKey().defaultRandom(),
  // kind = 출처만: uploaded(사용자 업로드) | external(자동 수집 — 코퍼스 시드, add 제안 승인분).
  // 이정표 지위는 isMilestone. 'milestone' 값은 폐기 — 레거시 행은 cleanupLegacyMilestones가 강등한다.
  kind: text("kind", { enum: ["uploaded", "external"] }).notNull().default("uploaded"),
  status: text("status", { enum: ["processing", "needs_review", "ready", "failed"] })
    .notNull()
    .default("processing"),
  title: text("title"),
  abstract: text("abstract"),
  venue: text("venue"),
  publicationDate: text("publication_date"),
  arxivId: text("arxiv_id"),
  s2Id: text("s2_id"),
  pdfPath: text("pdf_path"),
  firstPage: text("first_page"),
  fullText: text("full_text"),
  pages: jsonb("pages").$type<string[]>(),
  // 첫 쪽에 적힌 저자 소속의 읽기 원본(기관 스펙 §15 — 소속 읽기 잡 `affiliations`·이행 백필만 쓴다). null = 아직 안 읽음.
  // 저자별 값은 paper_authors.affiliations로 펼쳐 둔다(같은 트랜잭션) — 기관 링크·이동·씨앗은 그 칸을 읽는다.
  printedAffiliations: jsonb("printed_affiliations").$type<PrintedAffiliations>(),
  // 첫 쪽의 v1 판 글(기관 스펙 §16) — first_page는 인입 때 받은 **최신판**(버전 없는 arXiv 주소)이라 v2 이후 판이면 그 판의 소속이 적혀
  // 있다(Adam v9의 OpenAI). 그런 arXiv 논문에서만 소속 읽기 잡이 https://arxiv.org/pdf/<id>v1.pdf의 1쪽을 받아 둔다 — 논문 당시 소속은
  // 이 쪽에서 읽는다. null = 안 받음·받을 필요 없음(first_page가 v1·스탬프 없음·arXiv id 없음). 쓰는 곳은 affiliations 잡 하나.
  firstPageV1: text("first_page_v1"),
  // 이정표 지위 — kind(출처)와 분리된 단일 진실. 승인된 제안만 이 값을 바꾼다 (스펙 §3.3)
  isMilestone: boolean("is_milestone").notNull().default(false),
  // 코퍼스 큐레이션 메타 (업로드 논문은 전부 기본값 — 스펙 §3.5)
  fields: jsonb("fields").$type<string[]>().notNull().default([]),
  corpusAxis: text("corpus_axis", { enum: ["award", "impact", "direction", "trend"] }),
  corpusReason: text("corpus_reason"),
  org: text("org"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // D-2a §2.1 실체 계량 — 수확(/api/harvest)·주기 루틴이 채움. null=미수확.
  citationCount: integer("citation_count"),
  influentialCitationCount: integer("influential_citation_count"),
  referenceCount: integer("reference_count"),
  fieldsOfStudy: jsonb("fields_of_study").$type<string[]>().notNull().default([]),
  tldr: text("tldr"),
  doi: text("doi"),
  openAccessPdfUrl: text("open_access_pdf_url"),
  // 서지만 있는 논문(2026-11-25 · 0079 — 추가만, 둘 다 nullable): 공개 PDF를 얻지 못한 까닭과 그 까닭을 확인한 때 — **한 사실**(src/papers/no-pdf.ts).
  //   쓰기 = 수집 입구 collectPaper(받을 곳 없음 — no_open_pdf)·인입 fetch_pdf(주소가 PDF를 주지 않음 — blocked·gone) · 지우기 = PDF 붙이기(attach-pdf)와
  //   metadata가 arXiv ID를 새로 받아 arXiv PDF를 받으러 갈 때. 읽기 = isBibliographyOnly 한 술어(여정 단계가 할 일에서 뺀다 · 지도·카드·논문 페이지·서재 목록).
  noPdfReason: text("no_pdf_reason", { enum: NO_PDF_REASONS }),
  noPdfAt: timestamp("no_pdf_at"),
  // (구 citationYears 수용 곡선은 07-17 철거 — 연도 수집이 S2 부하로 07-14 제외된 뒤 레거시 잔재였다. 0019에서 컬럼 drop.)
  s2FetchedAt: timestamp("s2_fetched_at"),
  // S2에 참고문헌 목록을 마지막으로 물은 시각(2026-12-02 · 0081 — 추가만, nullable). S2가 목록을 비워 준 논문(S2분 행 없음 — 출판사가 막은 학회·저널
  // 논문: 12-02 비arXiv 208편 중 168편)은 여기서 30일이 지나야 다시 묻는다(src/ingest/harvest.ts referencesWanted — 인용 맥락 꽉 찬 논문 30일과 같은 꼴).
  // 쓰기 = S2에 참고문헌을 묻는 세 곳(재수확 harvestPaper · 인입 steps.ts references · 부팅 백필 backfill-references) — 답이 0건이어도 찍는다.
  // 0081 이전 값은 S2분 행이 없는 논문만 마지막 수확 시각으로 채웠다(그 수확이 참고문헌을 물었다). S2분 행이 있는 논문은 모름(null).
  s2ReferencesAskedAt: timestamp("s2_references_asked_at"),
  // ── 지도 멤버십(F-1 §6.6) — 온보딩·셸빙 ──
  //   pending_entry=수집됐으나 미입장(지도 미표시·도착 라운지 체크리스트 대상) / active=지도 표시 실물
  //   / shelved=지도 렌더만 제외(DB·서재·허브·렌즈 무영향 — 통계도 무영향, 단 지도 도넛 areaCounts는
  //   지도가 칠하는 것과 같아야 하므로 active 기준이다(G-1)). 기존 전량 active 백필, 신규=pending_entry.
  mapStatus: text("map_status", { enum: ["pending_entry", "active", "shelved"] })
    .notNull()
    .default("pending_entry"),
  // ── CWC(paperswithcode.co) 연동 (E-1 §2) — null=미수확 ──
  cwcId: text("cwc_id"),
  thumbnailUrl: text("thumbnail_url"),
  trendingScore: doublePrecision("trending_score"),
  bestRank: integer("best_rank"),
  bestMetric: text("best_metric"),
  benchmarkDataset: text("benchmark_dataset"),
  cwcFetchedAt: timestamp("cwc_fetched_at"),
  // §1.9 보강 3필드 — CWC 원문 jsonb 보존
  organizations: jsonb("organizations"),
  leaderboardRanks: jsonb("leaderboard_ranks"),
  // 07-17: /evaluations 수확 스냅숏(BenchEval[] — 데이터셋별 순위·값·총 참가 수 total 포함).
  //   "어디서 누구들 중 몇 위"의 원천. leaderboardRanks(paper payload 원문)와 별도 소스라 별도 컬럼(§6.5 ②).
  benchEvals: jsonb("bench_evals"),
  cwcPredecessors: jsonb("cwc_predecessors"),
  cwcSuccessors: jsonb("cwc_successors"),
  // ── venue 정본(§9, 07-18) — venue 텍스트 컬럼은 원문 보존, 표시·집계는 venueId 우선 ──
  //   venueId null = 미게재(arXiv 직행 — 가짜 venue 행 금지). venueYear = 게재 인스턴스 연도(실린 해 — arXiv 연도≠학회 연도:
  //   학회 목록 채널·S2의 DBLP 키(같은 출처·그럴듯한 해만 — venues.ts dblpVenueYear)·LLM 확인·사람이 쓴다). venueNote = oral/spotlight/poster.
  //   venueSource = 공급 채널(conferences>s2>seed 우선순위 게이트는 applyVenue 단일 지점).
  venueId: uuid("venue_id").references(() => venues.id),
  venueYear: integer("venue_year"),
  venueNote: text("venue_note"),
  venueSource: text("venue_source"),
  // ── LLM 출처 확인(2026-10-04 인박스 스펙 §7 verify.venue · 0063 — 추가만) ──
  //   venueCheckedAt = LLM이 마지막으로 답한 시각(null = 아직 안 봄). venueCheck = 그 답(VenueCheck — 사람이 LLM 지정을 풀면
  //   overruled가 선다). venueVerifyAttempts = 답 없이 끝난 시도(파싱 실패·예외) 수 — 답이 나면 0으로. 술어는 src/ops/venue-awaiting.ts 한 벌.
  venueCheckedAt: timestamp("venue_checked_at"),
  venueCheck: jsonb("venue_check").$type<VenueCheck>(),
  venueVerifyAttempts: integer("venue_verify_attempts").notNull().default(0),
  // ── 읽기 큐(G-2c §4, 07-22) — 사람 판단 컬럼(가드레일 ③: source/status와 같은 부류) ──
  //   null=자동(큐 미지정) / pinned=주력(큐 상단 고정) / later=나중에(큐 하단 보관).
  //   "새로 도착" 단은 별도 상태가 아니라 mapStatus='pending_entry'(도착 라운지)를 큐가 흡수한 것.
  queueState: text("queue_state", { enum: ["later", "pinned"] }),
  // ── 인박스 여정(2026-09-19 스펙 §3.2) — 새 표 없이 이 컬럼 4개가 단계를 만든다 ──────────
  //   단계 규칙은 src/journey/stage.ts getJourneyStage 한 곳(여기 주석은 뜻만 적는다).
  //   meta_source = 서지가 어느 경로로 붙었나. 'title_match'만 사람에게 묻는다(오매칭 위험 경로).
  metaSource: text("meta_source", { enum: META_SOURCES }),
  //   도착 확인 카드 [맞음]/[다른 논문] 처리 시각. null ∧ meta_source='title_match' = confirm_meta 단계.
  metaConfirmedAt: timestamp("meta_confirmed_at"),
  //   **폐지·역사**(2026-09-20 사용자 결정): 구 분류 카드 [확인]/[건너뛰기] 처리 시각.
  //   주 태스크가 자동 결정되며 그 카드와 단계가 함께 사라져 **읽는 코드가 없다**(getJourneyStage도
  //   안 본다). 지도 입장은 파이프라인 말단이 자동으로 한다(ingest/queue.ts enterMap).
  //   과거 행의 값은 역사라 컬럼은 존치한다(마이그레이션 없음).
  triageConfirmedAt: timestamp("triage_confirmed_at"), // 미사용(09-20~) — 위 주석
  //   "왜 보는가" 한 줄(선택) — 사람 소유 텍스트. 업로드 독(묶음 한 칸)·논문 페이지 헤더 편집이
  //   쓴다(POST /api/papers·/api/papers/arxiv·PATCH /api/papers/[id]/why). 상한(WHY_NOTE_MAX 2000 —
  //   corpus/why-note-rules.ts)은 API 검증이고 DB 제약이 아니다. 대화 포착은 이어 쓴다(줄바꿈 포함).
  whyNote: text("why_note"),
  // ── 입장 경로(2026-10-19 · 0068 — 추가 전용, 둘 다 nullable·기본값 없음) — 뜻은 위 ENTRY_VIAS·ENTRY_BYS 주석.
  //   생성 경로가 넣을 때 한 번 적고 이후 바뀌지 않는다(들어온 경로의 기록 — meta_source와 같은 부류). 기존 행은 0068 백필.
  entryVia: text("entry_via", { enum: ENTRY_VIAS }),
  entryBy: text("entry_by", { enum: ENTRY_BYS }),
});

// 변경 소식(§9 소비자, 07-18) — 수확이 조용히 덮어쓰던 변화의 사실 로그(재계산 불가한
// 관측 — §6.5 ④ 예외 아님). 방출은 값이 바뀌는 자리(applyVenue·harvestPaper·harvest-cwc)에서만.
export const paperEvents = pgTable("paper_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  // 'absorbed_duplicate'는 중복 흡수 알림(여정 §4/D3 — payload {uploadedAt, via}). 'citation_milestone'은 S2 계량 수확이
  // 피인용 문턱(1천·5천·1만…)을 넘긴 순간(홈 스포트라이트 §3 — detail {threshold, from, to, fromAt}). text enum이라 DDL 없음.
  // citation_surge·citation_milestone의 detail.fromAt = 이전 값을 읽은 시각(ISO — 직전 s2FetchedAt, 없으면 논문 createdAt).
  kind: text("kind", { enum: ["venue_change", "citation_surge", "rank_change", "absorbed_duplicate", "citation_milestone"] }).notNull(),
  title: text("title").notNull(), // 홈 소식 한 줄 문구(완성문 — 화면은 그대로 표시)
  detail: jsonb("detail"), // {from,to,delta…} 원자료 — 문구 재구성 아님, 진단용
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // 홈 흡수 알림 [닫기] 시각(§6.3 — POST /api/papers/[id]/events/ack). null = 아직 안 닫음.
  // venue_change류 소식은 이 칸을 쓰지 않는다(그쪽은 닫기 UI가 없다).
  acknowledgedAt: timestamp("acknowledged_at"),
});

// venue 정본 테이블(§9) — 모든 채널(S2 publicationVenue·ai-conferences)이 여기로 수렴.
//   slug = 약칭 소문자 정규화(채널 간 같은 학회가 같은 행으로 만나는 키).
export const venues = pgTable("venues", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  shortName: text("short_name").notNull(), // NeurIPS
  fullName: text("full_name").notNull(), // Neural Information Processing Systems
  kind: text("kind", { enum: ["conference", "journal", "workshop", "other"] }).notNull().default("other"),
  s2VenueId: text("s2_venue_id"), // S2 publicationVenue.id — 소스 키 격리(§6.5 ②)
  url: text("url"),
});

// ai-conferences 동기화 상태(§9) — 학회 목록·HF 데이터셋 리비전(sha) 격리 보관.
//   정기 회차(conferences 잡 14일): 목록 1요청 + sha 비교 ~10요청, 전량 스캔은 신규/리비전 변경 시만(연 5~10회).
export const conferenceSyncs = pgTable("conference_syncs", {
  slug: text("slug").primaryKey(), // cwc conference slug — "iclr-2025"
  hfDataset: text("hf_dataset").notNull(), // "ai-conferences/ICLR2025"
  sha: text("sha"), // 마지막 스캔 시점의 HF 리비전 — null=미스캔
  shortName: text("short_name").notNull(), // ICLR
  year: integer("year").notNull(), // 게재 인스턴스 연도
  paperCount: integer("paper_count"),
  syncedAt: timestamp("synced_at"),
});

// GitHub 직접 측정(07-17i — 혜성 채널 CWC 의존 탈피): 레포 정체(owner/name)가 키.
//   paper_repos는 CWC 재수확 때 전량 교체되므로 FK 불가 — repoKey 텍스트 키로 격리(§6.5 ②).
//   2점 롤링 창(prev→current)만 보관: starsPerHour = (stars−prevStars)/경과시간. 이력은 repo_star_history(0061).
export const repoStats = pgTable("repo_stats", {
  repoKey: text("repo_key").primaryKey(), // "owner/name"
  stars: integer("stars").notNull(),
  fetchedAt: timestamp("fetched_at").notNull(),
  prevStars: integer("prev_stars"),
  prevFetchedAt: timestamp("prev_fetched_at"),
  starsPerHour: doublePrecision("stars_per_hour"), // prev 없으면 null(부트스트랩 중)
  pushedAt: timestamp("pushed_at"), // 마지막 커밋 — "죽은 별" 판별 예비(F-후보)
  goneAt: timestamp("gone_at"), // 0062 — 마지막 수확이 404·451(사라짐)이면 그 시각, 다시 보이면 null(돌아온 레포는 속도 창을 새로 연다)
});

// 별 수 관측 이력(10-03 — 예전 repo_stats 머리 주석의 "이력화는 F-후보"의 실체): 수확 한 번 = 한 점. repo_stats(2점 창·현재값)는
// 그대로 두고 **덧붙이기만** 한다 — 스포트라이트 2차 "GitHub 별 증가 속도"가 평소 대비를 재려면 여러 점이 필요하다.
// 지난 관측은 다른 곳에서 다시 만들 수 없는 원천이다 — 파생값(별 속도·순위 변화)은 저장하지 않고 읽는 쪽이 계산한다.
// FK 없음: repo_stats와 같은 이유(paper_repos는 CWC 재수확 때 전량 교체 — repoKey 텍스트 키로 격리). 삭제 경로 없음: 점은
// 수확 회차마다(매일 회차 — 회차 크기 = ⌈대상 ÷ 목표 최대 나이⌉(src/jobs/coverage.ts), 레포는 목표 4일이라 한 레포가 나흘에 한 번)
// 생기므로 대상 ~100이면 해마다 만 행 안팎이다.
// 같은 레포에 24시간 안의 재관측(수동 수확 연타)은 점을 더하지 않는다(MIN_POINT_GAP_MS).
export const repoStarHistory = pgTable("repo_star_history", {
  repoKey: text("repo_key").notNull(),
  observedAt: timestamp("observed_at").notNull(),
  stars: integer("stars").notNull(),
}, (t) => [primaryKey({ columns: [t.repoKey, t.observedAt] })]);

// ── 저자 엔티티(2026-09-06 설계 §3) — 네 번째 kind 'author' ───────────────────────────────
// 절·이력은 entity_sections/entity_revisions 다형 저장소의 entityKind='author'를 재사용하고, 이 테이블은
// 정체성·지표·프로필 층만 담는다. 컬럼은 **소유 층**으로 나뉜다(ARCHITECTURE §1 소유권 표): C 결정론 층
// (시드·authors 잡 수확) / K 정체성·프로필 층(V 저자 검증기·사용자 API). K가 C 컬럼을 건드리는 유일한 경로는
// 교정·되돌리기의 **null 초기화**(§5.1·§5.3)다 — 값을 쓰지 않는다.

/** links 카드의 kind 어휘 — BENCHMARK_LINK_KINDS 선례(값·타입 한 줄, jsonb 안 필드라 값을 늘려도 DDL
 *  불변). S2 프로필 링크는 여기 없다: s2AuthorId에서 렌더 시 결정론 조립하므로 저장하지 않는다(§3.1). */
export const AUTHOR_LINK_KINDS = ["homepage", "scholar", "github", "affiliation"] as const;
export type AuthorLinkKind = (typeof AUTHOR_LINK_KINDS)[number];
export type AuthorLink = { kind: AuthorLinkKind; url: string; reason: string };

/** 저자 엔티티 편입 문턱 — 서재 논문(paper_authors) 편수. 별도 플래그가 아니라 V 저자 select가 매번 센다
 *  (3편 도달 자동 편입 — §4.2). 값을 바꾸면 검증 대기 큐가 즉시 넓어지거나 좁아진다. */
export const AUTHOR_ENTITY_MIN_PAPERS = 3;

/** 서재 밖 논문 한 편(S2 /author/{id}/papers의 순수 매핑 toAuthorPaperSnap — C 소유). s2Id·arxivId가
 *  "서재 보유" 렌더의 조인 키다(저장하지 않고 페이지가 papers와 inArray 1쿼리로 맞춘다 — §9 ⑦). */
export type AuthorPaperSnap = {
  s2Id: string; arxivId: string | null; title: string; year: number | null;
  venue: string | null; citationCount: number | null;
};

/** profile_snapshot의 형상 — authors 잡 수확이 **전량 교체**하는 파생 캐시(repo_stats 2점 창 선례 — 위).
 *  truncated = 받은 목록 < S2가 말한 논문 수(2026-11-25 묶음 수확 — semantic-scholar.ts toAuthorHarvest, 전엔 "응답 길이 == limit 1000"):
 *  목록이 잘렸을 수 있다는 표시(겹침 판정 "판정 불가"의 근거, §4.3).
 *  topCited ≤ 10 · recent ≤ 30, 겹치는 논문은 양쪽에 그대로(결정 4). fetchedAt은 ISO 문자열(jsonb 안). */
export type AuthorProfileSnapshot = {
  fetchedAt: string; hIndex: number | null; paperCount: number | null; citationCount: number | null;
  truncated: boolean; topCited: AuthorPaperSnap[]; recent: AuthorPaperSnap[];
};

/** 정체성 원장(author_identity_revisions)의 before/after 튜플 — 되돌리기가 복원하는 키 집합이 **정확히
 *  이 여섯 필드**다(§5.3: 대칭이라 옛 id는 aliases에서 빠지고 현 id는 aliases에 들어가지 않는다). */
export type IdentitySnapshot = {
  s2AuthorId: string | null; s2IdAliases: string[]; name: string; aliases: string[];
  currentAffiliation: string | null; links: AuthorLink[] | null;
  /** 정체성 층이 정한 다른 이름(authors.identity_aliases — 0076부터). 되돌리기는 이 값을 복원하고 aliases(파생 캐시)는 다시 계산한다.
   *  0076 이전 행에는 없다 — 그때는 aliases가 그 값이다(저자 스펙 §17.3). */
  identityAliases?: string[];
};

export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  // §2.2 정체성 = s2AuthorId(unique, null 허용 — S2 미매칭 저자는 name 기반 잔존).
  // name unique는 해제: 동명이인은 s2AuthorId로 갈라진다.
  name: text("name").notNull(),
  s2AuthorId: text("s2_author_id").unique(),
  // 다른 표기 — **파생 캐시**(저자 스펙 §17.3, 0076): 쓰는 곳은 src/authors/aliases.ts refreshAuthorAliases 하나다. 원천 넷 = 이 저자 논문 행에
  // S2가 적은 이름(paper_authors.listed_name) · 이 저자로 합쳐진 행의 이름(merged_into_id) · 정체성 층이 정한 이름(identity_aliases) ·
  // 0076 이전 값 중 출처를 가를 수 없는 것(legacy_aliases — 이름이 아직 없는 논문 행이 남은 동안만). 손으로 덧붙이지 않는다.
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  // 정체성 층(K — V 저자 검증기의 이름 정규화·LLM이 낸 다른 이름 · 사람 되돌리기)이 정한 다른 이름. 원장(author_identity_revisions)이 before/after로 남긴다.
  // 0076 백필 = 원장 행이 들인 이름 중 그때 aliases에 남아 있던 것.
  identityAliases: jsonb("identity_aliases").$type<string[]>().notNull().default([]),
  // 0076 이전 aliases 중 원장이 들이지 않은 것(같은 S2 id가 다른 표기로 왔을 때 resolveAuthor가 덧붙인 값 — 어느 논문의 표기인지 모른다). **얼린 값**:
  // 0076 백필 뒤로 아무도 쓰지 않는다. 이 저자의 논문 행 중 이름(listed_name)이 아직 없는 것이 남은 동안만 캐시에 든다(다음 수확이 채우면 빠진다).
  legacyAliases: jsonb("legacy_aliases").$type<string[]>().notNull().default([]),
  // 합쳐진 행의 정본 — entity_relations의 서 있는 author merged_into 관계의 **캐시**(institutions.merged_into_id와 같은 꼴 · 쓰기는
  // src/institutions/relations.ts 하나). not null이면 이 행은 남되 쓰이지 않는다: 논문 행은 정본으로 옮겨졌고, /authors/<slug>는 정본으로
  // 가고, resolveAuthor는 이 행으로 풀지 않고 정본으로 간다(저자 스펙 §17).
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => authors.id),
  hIndex: integer("h_index"),
  paperCount: integer("paper_count"),
  citationCount: integer("citation_count"),
  authorFetchedAt: timestamp("author_fetched_at"),

  // ── C 소유 결정론 층(저자 사이클 §3.1 — 시드·authors 잡 수확이 쓴다) ──
  // 페이지 경로 키(/authors/[slug] — ENTITY_PAGE_HREF.author). 0045가 전 행(4,050)을 백필했다(kebab(name)·
  // 충돌 -N·빈 base author-<id8>); 이후 신규 행은 resolveAuthor(ingest/authors.ts)가 authorSlug()로 준다.
  // **생성 후 불변** — 표시명 정규화(V 검증기)가 slug를 바꾸지 않는다(피드·backPath 링크 안정).
  slug: text("slug").notNull().unique(),
  // S2 author details의 affiliations/homepage. affiliations = S2 저자 프로필 소속(저자가 S2 페이지에 직접 적은 값 — 날짜·자동
  // 갱신 없음, 기관 스펙 §14·§15.1): **표시만** 하고 기관 링크·이동·씨앗에 쓰지 않는다(논문 당시 소속은 paper_authors.affiliations — 첫 쪽).
  // authors 잡 수확이 덮어쓰고, 논문 수확(S2 authors[].affiliations)은 이 칸이 비었을 때만 채운다. []/null의 뜻 구분 없음(aliases 동형) — notNull [].
  s2Affiliations: jsonb("s2_affiliations").$type<string[]>().notNull().default([]),
  s2Homepage: text("s2_homepage"),
  // 서재 밖 논문·지표 스냅샷 — authors 잡 수확이 전량 교체하는 파생 캐시. null = 미수확. 교정 직후에도 null로
  // 초기화된다(남의 논문 목록을 남기지 않는다, §5.1) — 다음 authors 잡 수확이 author_fetched_at IS NULL로 채운다.
  profileSnapshot: jsonb("profile_snapshot").$type<AuthorProfileSnapshot>(),

  // ── K 소유 정체성·프로필 층(V 저자 검증기·사용자 API가 쓴다 — ARCHITECTURE §1 명시 예외) ──
  // null = 미검증. reverted = 사용자가 correct를 되돌린 상태(재검증 버튼 노출 조건, §5.3).
  identityVerdict: text("identity_verdict", { enum: ["confirmed", "corrected", "ambiguous", "reverted"] }),
  // **최초 회차 수렴 마커** — 어느 판정이든 apply의 첫 문장(가드 UPDATE)이 세운다(무한 재선정 차단, §4.7).
  // 되돌리기도 이 값을 **유지**한다(자동 재교정 루프 차단) — 다시 null로 만드는 것은 재검증 API뿐.
  identityCheckedAt: timestamp("identity_checked_at"),
  // 재시도 상한 카운터 — 못 읽은 답(parse 실패)마다 +1(Verifier.noteAttempt 훅 · 규칙은 verify/attempt.ts), select의 모든 버킷 술어가 < 3.
  // 버튼(갱신·재검증)이 0으로 리셋한다. 호출 실패·apply 예외는 세지 않는다(저자 탓이 아니다 — 재시도 빈도는 러너의 단위 억제가 묶는다).
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  // 버튼 플래그(F-2 관례 — 웹은 DB만 세운다 + 잡 수동 요청 verify.author): refresh API가 now()로 세우고
  // apply refresh 가드가 null로 내린다. 웹 서버는 claude -p·S2·HTTP를 직접 부르지 않는다(§7).
  profileRefreshRequestedAt: timestamp("profile_refresh_requested_at"),
  // 교정이 밀어낸 옛 S2 id — resolveAuthor의 byS2 조회가 `s2_author_id = X OR s2_id_aliases @> [X]`로
  // 봐야 재수확(S2가 옛 id를 돌려준다)이 교정을 조용히 무효화하지 않는다(§8.3 — 이 사이클 리스크 1위).
  s2IdAliases: jsonb("s2_id_aliases").$type<string[]>().notNull().default([]),
  // LLM 발견 + HTTP 실측 생존 링크. **null = 미탐색 · `[]` 저장 금지**(benchmarks.links 계약 동형 — 실측
  // 생존분 0건이면 null 유지). reason 필수는 DB가 아니라 파서(parseLinks)가 강제한다.
  links: jsonb("links").$type<AuthorLink[]>(),
  // LLM 현 소속 — provenance 'llm'(기관 씨앗 **1층**). 되돌리기 튜플(IdentitySnapshot)에 포함.
  currentAffiliation: text("current_affiliation"),
  // 마지막 LLM 프로필 갱신 시점의 profile_snapshot 복사본 — "그 사이 무엇이 달라졌나"(diffAuthorSnapshots)의
  // 기준. 결정 5: 기준은 "직전 주간"이 아니라 "마지막 갱신 이후"다. refresh 가드 UPDATE가 profile_snapshot을 복사.
  profileSnapshotAtRefresh: jsonb("profile_snapshot_at_refresh").$type<AuthorProfileSnapshot>(),
}, (t) => [
  // V 저자 select의 버킷 술어(§4.2)가 두 마커로 갈린다 — 갱신(requested NOT NULL)·최초(checked NULL).
  index("authors_verify_queue_idx").on(t.identityCheckedAt, t.profileRefreshRequestedAt),
  // 정본으로 합쳐진 행 찾기(다른 표기 캐시의 원천 · 되돌리기).
  index("authors_merged_into_idx").on(t.mergedIntoId),
]);

export const paperAuthors = pgTable(
  "paper_authors",
  {
    paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => authors.id),
    position: integer("position").notNull(),
    // 첫 쪽 소속의 첫 항목(= affiliations[0], 없으면 null) — 이동(movement.ts)·표시가 읽는 주 소속. 아래 배열과 늘 같이 쓴다.
    affiliation: text("affiliation"),
    // 그 논문 **첫 쪽에 그 저자로 적힌** 논문 당시 소속 이름(기관 스펙 §15.1 — 정리한 인쇄 표기, now_at 제외, trim·빈 값 제외·
    // 첫 등장 순·중복 제거). 쓰는 곳은 소속 읽기 잡(`affiliations` — papers.printed_affiliations의 위치별 투영)과 §15.5 이행 백필뿐이다.
    // S2 수확은 더 쓰지 않는다(S2 authors[].affiliations는 날짜 없는 저자 프로필 값 — authors.s2_affiliations로 간다, §14) — 저자 행을
    // 다시 넣을 때는 같은 저자의 값을 그대로 옮긴다. 기관 재구축 ①·씨앗 author_affiliation 층은 이 배열만 읽고, 겸직 저자는 두 기관에 각각 센다.
    affiliations: jsonb("affiliations").$type<string[]>().notNull().default([]),
    // 그 논문의 저자 목록(S2)에 그 자리로 적힌 이름 그대로 · S2 저자 id(이름만 온 항목은 null) — 저자 스펙 §17.1(0076). 저자 행 교체
    // (ingest/paper-authors.ts replacePaperAuthors)가 넣을 때마다 쓴다. null·null = 0076 이전에 넣은 행(다음 수확이 채운다 — S2를 따로 묻지 않는다).
    // 행이 합쳐질 때(src/authors/merge.ts) 옮겨 가는 행의 이름이 비었으면 흡수된 행의 이름을 받는다(다음 수확이 S2 값으로 바꾼다).
    listedName: text("listed_name"),
    listedS2AuthorId: text("listed_s2_author_id"),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.authorId] })],
);

/**
 * 정체성 원장(저자 사이클 §3.2) — 이 사이클의 유일한 새 테이블. V 저자 검증기(actor llm)·사용자 API
 * (actor user)가 authors의 정체성 튜플(IdentitySnapshot)을 바꿀 때마다 before/after를 남기고, 되돌리기는
 * **행 단위**다(before의 키만 authors에 복원 + revert 행 + 원 행 reverted_by_id). entity_revisions를 못 쓰는
 * 이유: sectionKey NOT NULL이라 절이 아닌 튜플을 못 싣고, authors 컬럼 이전값 하나는 2회 이상 교정의
 * 이력을 잃는다. 다형이 아니라 FK(cascade)다 — 저자 행이 지워지면 원장도 따라간다(R10 재평가: authors
 * hard delete 경로 없음 → 유지).
 * action: verify(판정 기록 — 변경 없어도 남긴다: "검증됨" 사실) · correct(S2 id 재지정 또는 사용자 setS2) ·
 * profile_set(links·소속 갱신) · revert(사용자 되돌리기). verdict는 verify/correct 행에만(그 외 null).
 */
export const authorIdentityRevisions = pgTable(
  "author_identity_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorId: uuid("author_id").notNull().references(() => authors.id, { onDelete: "cascade" }),
    action: text("action", { enum: ["verify", "correct", "profile_set", "revert"] }).notNull(),
    verdict: text("verdict", { enum: ["confirmed", "corrected", "ambiguous"] }),
    before: jsonb("before").$type<IdentitySnapshot>(),
    after: jsonb("after").$type<IdentitySnapshot>(),
    reason: text("reason"),
    // LLM 근거·후보 id·겹침 k/N·절단 여부 — 형상은 생산자(verify/author/apply.ts)가 정한다. 화면은 접이식 JSON.
    evidence: jsonb("evidence").$type<Record<string, unknown>>(),
    actor: text("actor", { enum: ["llm", "user"] }).notNull(),
    // 자기참조 — **되돌려진** 원 행이 자기를 되돌린 revert 행을 가리킨다. null = 아직 되돌려지지 않음
    // (화면의 [되돌리기] 버튼 조건 · revert API의 대상 술어). drizzle 자기참조는 반환 타입 주석(AnyPgColumn)이
    // 없으면 순환 추론으로 tsc가 죽는다(drizzle 문서 관례).
    revertedById: uuid("reverted_by_id").references((): AnyPgColumn => authorIdentityRevisions.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 페이지 정체성 블록의 저자별 이력(최신순) — entity_revisions_entity_created_idx와 같은 패턴.
    index("author_identity_revisions_author_created_idx").on(t.authorId, t.createdAt),
  ],
);

// ── 기관 엔티티(2026-09-17 설계 §3) — 다섯째 kind 'institution' ─────────────────────────────
// 절·이력은 entity_sections/entity_revisions 다형 저장소의 entityKind='institution'을 재사용한다. 네 테이블은
// **소유 층**이 다르다(ARCHITECTURE §1 소유권 표 — T7이 등재): institutions·institution_aliases·
// institution_alias_revisions = K(V 기관 검증기·사용자 API·시드 CLI가 쓴다) / paper_institutions = K의 **파생**
// (rebuildPaperInstitutions 하나가 전량 교체 — §3.4·§7, 증분 갱신 없음). 씨앗 층은 넷이고 이 블록은 **읽기만** 한다(§15.2 — 처음 발견된
// 층 순): paper_authors.affiliations(첫 쪽에 그 저자로 적힌 소속 — 소속 읽기 잡이 쓴다) · papers.printed_affiliations의 바이라인
// (저자 표시 없는 논문 당시 기관) · papers.org · authors.current_affiliation. C는 이 네 테이블에 쓰지 않는다(§3.6).
// authors.s2_affiliations(S2 저자 프로필 — 날짜 없음)는 씨앗도 링크 원천도 아니다(§14·§15.1).
// 저자 블록(위)과 동형이되 정체성 층(S2 id)이 없다: 기관의 정체성은 slug·name 자체이고, 표기 변형은 컬럼(aliases)이
// 아니라 **별칭 원장**(institution_aliases)이 흡수한다 — 그래서 ENTITY_KIND_TABLES.institution.aliases는 null이다.

/** links 카드의 kind 어휘 — AUTHOR_LINK_KINDS 동형(값·타입 한 줄, jsonb 안 필드라 값을 늘려도 DDL 불변). */
export const INSTITUTION_LINK_KINDS = ["homepage", "research", "github"] as const;
export type InstitutionLinkKind = (typeof INSTITUTION_LINK_KINDS)[number];
export type InstitutionLink = { kind: InstitutionLinkKind; url: string; reason: string };

/** 프로필 최초 편입 문턱 — 서재 편수(paper_institutions). AUTHOR_ENTITY_MIN_PAPERS 동형: 플래그가 아니라 V 기관
 *  select의 "최초" 버킷이 매번 센다(§5.2 ③). */
export const INSTITUTION_ENTITY_MIN_PAPERS = 3;
/** 승격 묶음 상한 — pending raw를 정렬 뒤 이 크기로 잘라 묶음 1 = LLM 호출 1 = 예산 1(§5.2 ①). */
export const INSTITUTION_PROMOTE_BATCH = 20;
/** parent_id 사슬 최대 깊이(D3: 기관 + 선택적 상위 2단). DB 제약이 아니라 apply·API 가드가 강제한다(§3.1). */
export const INSTITUTION_MAX_DEPTH = 2;
/** 검증 재시도 상한 — verify_attempts(institutions 프로필 · institution_aliases 승격 묶음) < 이 값인 것만 select가
 *  집는다. **여기가 한 원천이다**(결정 D21): V 기관 select(T4)·화면의 "좌초" 뱃지·`institutionAliasSummary`(T6)가
 *  전부 이 상수를 import한다 — 리터럴 3을 두 벌 두면 상한을 올릴 때 화면과 큐가 갈린다. 버튼(refresh·repromote)이
 *  0으로 리셋하는 것이 사용자 쪽 탈출구(§5.2·§6). */
export const INSTITUTION_VERIFY_MAX_ATTEMPTS = 3;

/** 별칭 원장의 결정 주체 어휘(§3.2): pending(규칙 미접·검증기 버킷 ①) · rule(씨앗표 일치) · llm(승격 판정 —
 *  institution_id null이면 "기관 아님") · manual(사용자 재지정 — 규칙 재적용·LLM이 덮지 않는다). */
export const INSTITUTION_ALIAS_SOURCES = ["pending", "rule", "llm", "manual"] as const;
export type InstitutionAliasSource = (typeof INSTITUTION_ALIAS_SOURCES)[number];
/** raw가 처음 발견된 씨앗 층(표시용) — 넷(§15.2): author_affiliation(paper_authors.affiliations — 첫 쪽에 그 저자로 적힌 소속) ·
 *  paper_org(papers.org) · current_affiliation(authors.current_affiliation — LLM 현 소속) · paper_byline(papers.printed_affiliations에서
 *  저자 표시 없이 적힌 논문 당시 기관 — printed-shape bylineNames). 배열 순서는 어휘가 늘어난 순서이고, 씨앗 적용(seed.ts)이 층을 훑는
 *  순서(= 처음 발견 판정)는 저자 → 바이라인 → org → 현 소속이다. */
export const INSTITUTION_ALIAS_LAYERS = ["author_affiliation", "paper_org", "current_affiliation", "paper_byline"] as const;
export type InstitutionAliasLayer = (typeof INSTITUTION_ALIAS_LAYERS)[number];
/** 되돌리기 원장의 action 어휘(§3.3). */
export const INSTITUTION_ALIAS_ACTIONS = ["promote", "reassign", "revert", "skip"] as const;
export type InstitutionAliasAction = (typeof INSTITUTION_ALIAS_ACTIONS)[number];
/** 첫 쪽 소속의 종류(기관 스펙 §15.1). now_at을 뺀 다섯이 **논문 당시 소속**이다(PAPER_TIME_KINDS). */
export const PRINTED_KINDS = ["affiliation", "email_domain", "team", "work_done_at", "now_at", "visiting"] as const;
export type PrintedKind = (typeof PRINTED_KINDS)[number];
export const PAPER_TIME_KINDS: readonly PrintedKind[] = ["affiliation", "email_domain", "team", "work_done_at", "visiting"];
/** 첫 쪽에 적힌 기관 하나 — name = 정리한 인쇄 표기(별칭 원장 raw로 쓰인다), printed = 인쇄 원문 조각(≤120자), authorPositions = paper_authors.position. */
export type PrintedInstitution = { name: string; unit: string | null; printed: string; kind: PrintedKind; authorPositions: number[] };
/** papers.printed_affiliations — 읽은 결과 또는 실패 기록. source dryrun = 11-15 시험값 이행(§15.5), llm = 소속 읽기 잡. */
export type PrintedAffiliations =
  | {
      v: 1; status: "read"; source: "llm" | "dryrun"; readAt: string; model: string | null;
      /** llm 읽기의 프롬프트 판(src/institutions/printed.ts PRINTED_PROMPT_VERSION — 규칙을 바꾼 뒤 옛 판 읽기를 가리는 표지).
       *  dryrun(§14 시험값 이행)은 이 프롬프트로 읽은 것이 아니라 없다. */
      promptVersion?: number;
      /** 첫 쪽에 소속·팀 바이라인·쓸 수 있는 메일이 하나라도 있었나. */
      hasInfo: boolean;
      /** 첫 쪽 저자와 DB 저자 목록이 같은 사람들인가 — null = 첫 쪽에 저자 이름이 없다(팀 보고서 등) · 대조할 DB 목록이 비었다 ·
       *  source "dryrun"이면 대조하지 않았다(시험은 이 칸을 묻지 않았다). */
      authorListMatches: boolean | null;
      /** 첫 쪽에 이름은 있는데 소속을 못 찾은 저자 위치. */
      unassigned: number[];
      institutions: PrintedInstitution[];
      // ── 판(기관 스펙 §16 — 칸이 없으면 판을 적기 전의 옛 기록: 이행 백필이 first_page 스탬프로 채운다) ──
      /** 읽은 쪽의 arXiv 판("v1"·"v9" — 스탬프 "arXiv:1412.6980v9 [cs.LG] 30 Jan 2017"). null = 스탬프 없는 쪽(arXiv 밖 PDF 등). */
      version?: string | null;
      /** 그 판의 날짜(YYYY-MM-DD — 스탬프의 날짜). version이 null이면 null. */
      versionDate?: string | null;
      /** v1이 아닌 판을 논문 당시로 둔 기록에서 v1 쪽 받기·읽기가 실패한 수(시도로 세는 실패만 — 일시 장애는 안 센다). 상한이면 더 받지 않는다. */
      v1Attempts?: number;
      /** v1 쪽을 끝내 못 받아(읽어) 최신판을 논문 당시로 둔 까닭 한 줄 — 있으면 잡이 다시 받지 않는다. */
      note?: string;
      /** 이 v1 읽기가 대신한 최신판 읽기의 출처 — 그 판에만 보인 소속은 entity_relations 관찰(source paper_version)로 갔다. */
      later?: { version: string; versionDate: string | null; source: "llm" | "dryrun"; readAt: string; model: string | null };
    }
  | { v: 1; status: "failed"; attempts: number; at: string; error: string };

/** 파생 링크의 원천 층(§3.4·§15.2) — author_affiliation = 저자별(paper_authors.affiliations) · paper_byline = 첫 쪽에 저자 표시 없이
 *  적힌 논문 당시 기관(팀 바이라인·목록 밖 저자 — 저자별 링크에 없는 기관만) · paper_org = 그 논문에 author_affiliation·paper_byline
 *  링크가 하나도 없을 때만 보탠다(§7·§15.2 ③ — 모기업 수준 값이 세밀한 값을 덮지 않게). */
export const PAPER_INSTITUTION_VIA = ["author_affiliation", "paper_org", "paper_byline"] as const;
export type PaperInstitutionVia = (typeof PAPER_INSTITUTION_VIA)[number];

/** profile_snapshot의 형상(§3.1) — 저자와 달리 외부 수확물이 아니라 **결정론 지표**다(computeInstitutionSnapshot이
 *  paper_institutions·paper_authors·앵커 소속(loadPaperAnchors)에서 계산 — T3). byYearArea의 안쪽 키는 anchorId 또는 "residual"(앵커 묶음 —
 *  앵커를 바꾸면 안쪽 키가 바뀐다. diffInstitutionSnapshots는 바깥 키(연도)만 비교하므로 잡음이 없고, 저장된 옛 행의 slug·"misc" 키도 같은 이유로 무해).
 *  topAuthors ≤ 10. takenAt은 ISO 문자열. "마지막 갱신 이후 달라진 것"은 diffInstitutionSnapshots(atRefresh, **now**)
 *  이고 now는 **그 자리에서 다시 계산한 라이브 값**이다(저장된 profile_snapshot이 아니다 — 결정 D19). */
export type InstitutionProfileSnapshot = {
  takenAt: string; paperCount: number; authorCount: number;
  byYearArea: Record<string, Record<string, number>>;
  topAuthors: { slug: string; name: string; papers: number }[];
  latestYear: string | null;
};

export const institutions = pgTable("institutions", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 페이지 경로 키(/institutions/[slug] — ENTITY_PAGE_HREF.institution). kebab(name)·충돌 -N. **생성 후 불변**(§3.1).
  slug: text("slug").notNull().unique(),
  // 정본 표기(기관의 공식 영문 표기 — 승격 프롬프트 규칙 §5.3).
  name: text("name").notNull(),
  // D3 상위(모기업) — 선택적 2단. 자기참조라 반환 타입 주석(AnyPgColumn) 필요(author_identity_revisions.reverted_by_id 관례).
  // 깊이 ≤ INSTITUTION_MAX_DEPTH·순환 금지는 apply·API 가드가 강제(DB 제약 아님).
  parentId: uuid("parent_id").references((): AnyPgColumn => institutions.id),
  // 흡수처 — 합병은 이동으로 세지 않는다(D3). not null이면 링크·궤적·이동이 전부 흡수처로 접힌다(§3.4·§7)
  // 그리고 V 기관 select의 프로필 버킷 ②③에서 빠진다(§5.2).
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => institutions.id),
  // LLM 발견 + HTTP 실측 생존 링크. **null = 미탐색 · `[]` 저장 금지**(authors.links 계약 동형).
  links: jsonb("links").$type<InstitutionLink[]>(),

  // ── 프로필 마커 한 벌(저자 §3.1 동형 — V 기관 검증기·refresh API가 쓴다) ──
  // 최초 수렴 마커 — initial apply의 첫 문장(가드 UPDATE)이 세운다. null = 프로필 없음.
  profileCheckedAt: timestamp("profile_checked_at"),
  // 재시도 상한 카운터 — 못 읽은 답(parse 실패)마다 +1(noteAttempt · 규칙은 verify/attempt.ts — 호출 실패·apply 예외는 안 센다), select 버킷 술어가 < INSTITUTION_VERIFY_MAX_ATTEMPTS.
  // 버튼(refresh)이 0으로 리셋.
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  // 버튼 플래그 — refresh API가 now()로 세우고 refresh apply 가드가 null로 내린다. 웹 서버는 LLM을 직접 부르지 않는다(§6).
  profileRefreshRequestedAt: timestamp("profile_refresh_requested_at"),
  // 결정론 지표 스냅샷(InstitutionProfileSnapshot) — **apply 시점 기록(감사값)**: 생산자는 V 기관 검증기 apply 하나이고
  // (T4 — initial·refresh 둘 다 이 컬럼과 아래 at_refresh에 같은 값을 쓴다) 재구축(T3)은 이 컬럼을 건드리지 않는다.
  // 화면·프롬프트가 쓰는 "지금의 지표"와 "달라진 것"은 **라이브 계산**이다(computeInstitutionSnapshot을 그 자리에서
  // 한 번 불러 아래 at_refresh와 diff — 결정 D19. 저장값끼리 비교하면 둘이 같은 값이라 영구 공백이 된다).
  profileSnapshot: jsonb("profile_snapshot").$type<InstitutionProfileSnapshot>(),
  // 마지막 LLM 프로필 갱신 시점의 복사본 — "그 사이 무엇이 달라졌나"의 **기준선**(저자 profile_snapshot_at_refresh 동형).
  // 비교 상대는 라이브 계산값이다(위 도크 · D19).
  profileSnapshotAtRefresh: jsonb("profile_snapshot_at_refresh").$type<InstitutionProfileSnapshot>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // V 기관 select의 프로필 버킷 ②③ 술어(§5.2) — authors_verify_queue_idx 동형.
  index("institutions_verify_queue_idx").on(t.profileCheckedAt, t.profileRefreshRequestedAt),
]);

/**
 * 별칭 원장(§3.2) — 원문 표기 → 기관. 규칙·LLM·사용자 결정의 **단일 원장**이고 재구축(§7)은 이 표를 **읽기만** 한다
 * (결정은 여기에만 산다 — §12 "재구축이 사용자 결정을 덮음" 완화). raw는 전처리 **전** 원문을 trim만 한 값 —
 * 원천 문자열(paper_authors.affiliations 항목·papers.printed_affiliations의 바이라인 institutions[].name(printed-shape bylineNames)·
 * papers.org·authors.current_affiliation)과 정확히 조인돼야 재구축이 결정론이다.
 * 행은 지우지 않는다. 재지정은 UPDATE + 원장 행(아래 institution_alias_revisions).
 */
export const institutionAliases = pgTable("institution_aliases", {
  raw: text("raw").primaryKey(),
  // null = 아직 못 접음(pending) 또는 "기관 아님"(llm skip·manual) — source가 뜻을 가른다.
  institutionId: uuid("institution_id").references(() => institutions.id),
  source: text("source", { enum: INSTITUTION_ALIAS_SOURCES }).notNull(),
  // 승격 재시도 상한 — pending에만 의미(묶음 실패 시 묶음의 raw 전부 +1, repromote가 0으로 리셋).
  // 술어의 상한도 INSTITUTION_VERIFY_MAX_ATTEMPTS 한 원천(D21).
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  decidedAt: timestamp("decided_at"),
  layer: text("layer", { enum: INSTITUTION_ALIAS_LAYERS }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/**
 * 되돌리기 원장(§3.3 — author_identity_revisions 동형). 되돌리기는 **최신 행만**: before_id를 aliases에 복원(source=manual,
 * actor user) + revert 행 + 원 행 reverted_by_id. before/after는 FK를 걸지 않는다 — null이 "기관 아님"이라는 값이고,
 * 되돌리기가 복원하는 것은 id 값이지 행의 생존이 아니다. FK(cascade)는 raw뿐 — 별칭 행이 지워지면 원장도 따라간다.
 */
export const institutionAliasRevisions = pgTable(
  "institution_alias_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    raw: text("raw").notNull().references(() => institutionAliases.raw, { onDelete: "cascade" }),
    action: text("action", { enum: INSTITUTION_ALIAS_ACTIONS }).notNull(),
    beforeId: uuid("before_id"),
    afterId: uuid("after_id"),
    reason: text("reason"),
    // LLM 근거·묶음 id — 형상은 생산자(verify/institution/apply.ts)가 정한다. 화면은 접이식 JSON.
    evidence: jsonb("evidence").$type<Record<string, unknown>>(),
    // 어휘는 스펙 §3.3 그대로. **`rule`은 현재 생산자가 없다(결정 D6)** — 규칙(씨앗표) 판정은 원장 행을 남기지 않고
    // 증거를 institution_aliases.source='rule'·decided_at에 둔다(원장은 결정이 **바뀔 때**의 기록이고 action 어휘에도
    // 초기 규칙 자리가 없다). 값은 예비로 보존한다: 훗날 규칙 재적용이 결정을 덮게 되면 그 행의 actor가 된다.
    actor: text("actor", { enum: ["rule", "llm", "user"] }).notNull(),
    // 자기참조 — 되돌려진 원 행이 자기를 되돌린 revert 행을 가리킨다(화면 [되돌리기] 조건 · revert API 술어).
    revertedById: uuid("reverted_by_id").references((): AnyPgColumn => institutionAliasRevisions.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 별칭 표의 raw별 이력(최신순) — author_identity_revisions_author_created_idx 동형.
    index("institution_alias_revisions_raw_created_idx").on(t.raw, t.createdAt),
  ],
);

/**
 * 다섯째 kind의 paper_X 링크 테이블(§3.4) — **파생**. 원천은 rebuildPaperInstitutions(db) 하나(T3): 별칭이 바뀌는
 * 모든 경로가 같은 트랜잭션에서 DELETE 전량 + INSERT. 흡수된 기관은 링크에 남지 않고 흡수처로 접힌다. quotes 컬럼
 * 없음(paper_authors 동형 — ENTITY_KIND_TABLES.institution.link.quotes = null, 발췌 폴백은 on_demand라 도달 안 함).
 */
export const paperInstitutions = pgTable(
  "paper_institutions",
  {
    paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    institutionId: uuid("institution_id").notNull().references(() => institutions.id),
    via: text("via", { enum: PAPER_INSTITUTION_VIA }).notNull(),
    // 그 논문에서 이 기관 소속 저자 수 — via paper_org·paper_byline이면 0(저자 표시 없는 링크).
    authorCount: integer("author_count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.institutionId] })],
);

// ── 날짜 있는 관계(2026-11-16 기관 스펙 §16 · 0075) — 저자 소속 관찰 · 기관 사이 관계 ─────────────────────────────
// 소속과 계층에 **시간**이 없었다: authors.current_affiliation은 날짜 없이 덮어쓰는 문장 하나, institutions.parent_id·merged_into_id는
// 날짜·이력 없는 칸, 씨앗표는 씨앗 적용마다 다시 덮었다. 한 표가 "언제부터 언제까지 무엇이었나"를 행으로 담는다.
// entity_sections·entity_revisions와 같은 **다형**(subject_kind + subject_id) — 주어가 저자·기관 두 표에 걸쳐 subject_id에 FK가 없다
// (참조 무결성은 쓰기 모듈의 kind와 읽기 함수의 조인에 있다). 목적어는 기관 관계면 기관 id(FK), 저자 관찰이면 **인쇄·원문 표기 그대로**
// (object_raw — 표기 → 기관 접기는 별칭 원장 하나의 결정이라 저자 관찰에 접은 기관 id를 적지 않는다).
// 쓰는 곳은 src/institutions/relations.ts 한 모듈이고, 이 표에서 나오는 캐시 둘도 그 모듈만 쓴다(같은 트랜잭션):
//   authors.current_affiliation = 그 저자의 최신 author_verify|user 관찰 · institutions.parent_id·merged_into_id = 지금 서 있는
//   part_of·merged_into 관계(valid_to null ∧ 대체되지 않음). 논문 당시 소속(paper_authors.affiliations — v1 첫 쪽)은 여기 다시 적지 않는다.

/** 주어 종류 — author(저자 소속 관찰) · institution(기관 사이 관계). */
export const ENTITY_RELATION_SUBJECT_KINDS = ["author", "institution"] as const;
export type EntityRelationSubjectKind = (typeof ENTITY_RELATION_SUBJECT_KINDS)[number];
/** 저자 관계 어휘 — 소속 관찰 하나. */
export const AUTHOR_RELATION_KINDS = ["affiliated_with"] as const;
/** 저자 사이 관계(저자 스펙 §17.2 · 0076) — merged_into(같은 사람 — 주어 행이 목적어 정본으로 합쳐졌다 · 캐시 authors.merged_into_id) ·
 *  distinct_from(사람이 "다른 사람"이라고 판단했다 — 주어 = 두 id 중 코드유닛 순으로 앞). 목적어는 저자 id(object_author_id). */
export const AUTHOR_PERSON_RELATION_KINDS = ["merged_into", "distinct_from"] as const;
export type AuthorPersonRelationKind = (typeof AUTHOR_PERSON_RELATION_KINDS)[number];
/** 저자 사이 관계의 출처 — auto(결정론 규칙 — src/authors/duplicates.ts) · user(사람 — 인박스). */
export const AUTHOR_PERSON_RELATION_SOURCES = ["auto", "user"] as const;
export type AuthorPersonRelationSource = (typeof AUTHOR_PERSON_RELATION_SOURCES)[number];
/** 기관 관계 어휘 — part_of(상위 조직 · 캐시 parent_id) · merged_into(흡수 · 캐시 merged_into_id) · renamed_to(개명 — 기록만) ·
 *  spun_out_of(분사 — 기록만). 앞의 둘은 주어마다 지금 서 있는 관계가 하나다. */
export const INSTITUTION_RELATION_KINDS = ["part_of", "merged_into", "renamed_to", "spun_out_of"] as const;
export type InstitutionRelationKind = (typeof INSTITUTION_RELATION_KINDS)[number];
export const ENTITY_RELATION_KINDS = [...AUTHOR_RELATION_KINDS, ...INSTITUTION_RELATION_KINDS, "distinct_from"] as const;
export type EntityRelationKind = (typeof ENTITY_RELATION_KINDS)[number];
/** 저자 관찰의 출처 — paper_version(논문의 v2 이후 판 첫 쪽에만 적힌 이름 · valid_from = 그 판의 날짜) · now_at(첫 쪽 "Now at X" 각주 ·
 *  valid_from = 그 쪽 판의 날짜) · author_verify(저자 검증기의 현 소속 · valid_from = 검증한 날) · user(사람 — 되돌리기). 캐시
 *  current_affiliation은 뒤의 둘만 본다. */
export const AUTHOR_OBSERVATION_SOURCES = ["paper_version", "now_at", "author_verify", "user"] as const;
export type AuthorObservationSource = (typeof AUTHOR_OBSERVATION_SOURCES)[number];
/** 기관 관계의 출처 — seed(씨앗표 · 한 번만 넣는다) · llm(기관 승격) · user(별칭 재지정 API의 새 기관). */
export const INSTITUTION_RELATION_SOURCES = ["seed", "llm", "user"] as const;
export type InstitutionRelationSource = (typeof INSTITUTION_RELATION_SOURCES)[number];
export const ENTITY_RELATION_SOURCES = ["paper_version", "now_at", "author_verify", "user", "seed", "llm", "auto"] as const;
export type EntityRelationSource = (typeof ENTITY_RELATION_SOURCES)[number];

const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

export const entityRelations = pgTable(
  "entity_relations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subjectKind: text("subject_kind", { enum: ENTITY_RELATION_SUBJECT_KINDS }).notNull(),
    // 다형 — authors.id 또는 institutions.id(FK 없음 · 머리주석).
    subjectId: uuid("subject_id").notNull(),
    kind: text("kind", { enum: ENTITY_RELATION_KINDS }).notNull(),
    // 기관 관계의 목적어. 기관 행이 지워지면(별칭 되돌리기의 빈 새 기관 삭제) 그 기관을 가리키던 관계도 함께 간다.
    objectInstitutionId: uuid("object_institution_id").references(() => institutions.id, { onDelete: "cascade" }),
    // 저자 관찰의 목적어 — 첫 쪽에 적힌 이름·검증기가 적은 현 소속 문장 그대로(trim). 별칭 원장 raw와 같은 키 규칙.
    objectRaw: text("object_raw"),
    // 저자 사이 관계(merged_into·distinct_from — 0076)의 목적어 저자. 그 저자 행이 지워지면 관계도 함께 간다.
    objectAuthorId: uuid("object_author_id").references((): AnyPgColumn => authors.id, { onDelete: "cascade" }),
    // 그 사실이 서 있던 기간(날짜 — 시각이 아니다). null = 모름. valid_to null = 아직 서 있다(끝난 날을 모름 포함).
    validFrom: date("valid_from", { mode: "string" }),
    validTo: date("valid_to", { mode: "string" }),
    source: text("source", { enum: ENTITY_RELATION_SOURCES }).notNull(),
    // 논문 출처 관찰(paper_version·now_at)의 논문과 판("v9" — 스탬프 없는 쪽이면 null). 논문이 지워지면 함께 간다.
    paperId: uuid("paper_id").references(() => papers.id, { onDelete: "cascade" }),
    paperVersion: text("paper_version"),
    // 근거 — 인쇄 원문 조각·URL·사유·묶음 id·원장 행 id(형상은 relations.ts 생산자가 정한다). 화면은 접이식 JSON.
    evidence: jsonb("evidence").$type<Record<string, unknown>>(),
    // 이 행을 대신한 행(정정 — 끝난 사실은 valid_to로 닫고, 틀렸던 기록은 대체한다). 자기 id면 대체 없이 철회(사람이 되돌린 관찰).
    // null = 서 있는 기록. 자기참조라 반환 타입 주석(AnyPgColumn) 필요 — author_identity_revisions.reverted_by_id 관례.
    supersededBy: uuid("superseded_by").references((): AnyPgColumn => entityRelations.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 주어·종류·목적어·출처의 조합 — 저자 소속은 affiliated_with + 원문 표기, 저자 사이는 merged_into·distinct_from + 저자 id(자기 자신 금지 —
    // 0076), 기관은 네 관계 + 기관 id(자기 자신 금지).
    check("entity_relations_shape", sql`(
      ${t.subjectKind} = 'author' and ${t.kind} in (${sqlList(AUTHOR_RELATION_KINDS)})
        and ${t.objectInstitutionId} is null and ${t.objectAuthorId} is null and ${t.objectRaw} is not null and btrim(${t.objectRaw}) <> ''
        and ${t.source} in (${sqlList(AUTHOR_OBSERVATION_SOURCES)})
    ) or (
      ${t.subjectKind} = 'author' and ${t.kind} in (${sqlList(AUTHOR_PERSON_RELATION_KINDS)})
        and ${t.objectAuthorId} is not null and ${t.objectAuthorId} <> ${t.subjectId} and ${t.objectInstitutionId} is null and ${t.objectRaw} is null
        and ${t.source} in (${sqlList(AUTHOR_PERSON_RELATION_SOURCES)})
    ) or (
      ${t.subjectKind} = 'institution' and ${t.kind} in (${sqlList(INSTITUTION_RELATION_KINDS)})
        and ${t.objectInstitutionId} is not null and ${t.objectAuthorId} is null and ${t.objectRaw} is null and ${t.objectInstitutionId} <> ${t.subjectId}
        and ${t.source} in (${sqlList(INSTITUTION_RELATION_SOURCES)})
    )`),
    // 논문 출처 관찰만 논문을 든다 · 판은 논문이 있을 때만 · paper_version 관찰은 판이 있다(v2 이후 판에서 왔다).
    check("entity_relations_paper", sql`(${t.source} in ('paper_version', 'now_at')) = (${t.paperId} is not null)
      and (${t.paperVersion} is null or ${t.paperId} is not null)
      and (${t.source} <> 'paper_version' or ${t.paperVersion} is not null)`),
    check("entity_relations_period", sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
    // 같은 관찰은 한 번(relations.ts가 ON CONFLICT DO NOTHING으로 거른다). superseded_by까지 키에 넣어 **서 있는 행끼리만** 겹치지 않게
    // 한다 — 대체된 행과 같은 관찰을 다시 적는 것(되돌린 뒤 다시 검증)은 막지 않는다. null끼리도 같다고 본다(NULLS NOT DISTINCT).
    unique("entity_relations_same_uq").on(
      t.subjectKind, t.subjectId, t.kind, t.objectInstitutionId, t.objectAuthorId, t.objectRaw, t.validFrom, t.source, t.paperId, t.paperVersion,
      t.supersededBy,
    ).nullsNotDistinct(),
    // 주어별 읽기·캐시 다시 맞추기(relations.ts) — entity_revisions_entity_created_idx와 같은 선행열 규칙.
    index("entity_relations_subject_idx").on(t.subjectKind, t.subjectId, t.kind),
    // 목적어 기관별 역조회(하위·흡수 관계를 가진 기관 찾기) · 논문별 관찰 교체(소속 읽기 잡).
    index("entity_relations_object_idx").on(t.objectInstitutionId),
    index("entity_relations_paper_idx").on(t.paperId),
    // 저자 사이 관계의 역조회(정본 쪽에서 합쳐진 행·"다른 사람" 판단 찾기).
    index("entity_relations_object_author_idx").on(t.objectAuthorId),
  ],
);

/**
 * 같은 사람일 수 있는 저자 두 행 — 인박스 저자 흐름의 셋째 카드("이 두 저자는 같은 사람인가?")의 재료(저자 스펙 §17.4 · 0076). **파생**:
 * 결정론 규칙(src/authors/duplicates.ts)이 돌 때마다 통째로 다시 쓴다(사람의 판단은 여기가 아니라 entity_relations — merged_into·distinct_from).
 * 대기 술어(src/authors/pair-awaiting.ts)는 두 행이 아직 합쳐지지 않았고 둘 사이에 서 있는 판단이 없을 때만 카드로 센다.
 * canonical_id = 합치면 남을 행(규칙의 정본 순서) · absorbed_id = 합쳐질 행. evidence = 카드가 보이는 근거(DuplicateEvidence).
 */
export const authorMergeCandidates = pgTable("author_merge_candidates", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalId: uuid("canonical_id").notNull().references(() => authors.id, { onDelete: "cascade" }),
  absorbedId: uuid("absorbed_id").notNull().references(() => authors.id, { onDelete: "cascade" }),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
  computedAt: timestamp("computed_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("author_merge_candidates_pair_uq").on(t.canonicalId, t.absorbedId),
  check("author_merge_candidates_two", sql`${t.canonicalId} <> ${t.absorbedId}`),
]);

export const ingestJobs = pgTable("ingest_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  // "wiki"는 08-22 스텝 제거(S-Task B2 — queue.ts 레지스트리·사슬에서 삭제) 후에도 enum에 남긴다 —
  // activity_log "wiki_update"(아래 activityLog 주석)와 같은 판단: 실DB에 과거 step='wiki' 원장 행이
  // 실재하고, enum에서 빼면 그 행들이 타입 밖 값이 된다. 큐는 pending만 집고 레지스트리 밖 스텝은
  // runNextJob 서두가 done으로 종결하므로 무해. 위키 부활 시에도 새 스텝명을 쓸 것(steps.ts graph 주석).
  step: text("step", { enum: ["fetch_pdf", "extract", "metadata", "embed", "reception", "references", "graph", "wiki", "cwc"] }).notNull(),
  status: text("status", { enum: ["pending", "running", "done", "failed"] })
    .notNull()
    .default("pending"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  // 백오프: 이 시각 이전에는 워커가 잡을 집지 않는다
  runAfter: timestamp("run_after").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const highlights = pgTable("highlights", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  page: integer("page").notNull(),
  // 하이라이트 2.0: position jsonb에 신 모델 { page, rects:[{x,y,w,h}], anchorText } (% 좌표 0~1).
  // 컬럼 구조는 불변 — jsonb 내용만 신형(구 rph ScaledPosition 행은 0011에서 백업 후 삭제됨, §3.6).
  position: jsonb("position").$type<Record<string, unknown>>().notNull(),
  selectedText: text("selected_text").notNull(),
  // 4색 형광펜 (참조 구현 features/annotate.js COLORS). enum: yellow|green|pink|blue.
  color: text("color").notNull().default("yellow"),
  comment: text("comment"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const highlightAnswers = pgTable("highlight_answers", {
  id: uuid("id").primaryKey().defaultRandom(),
  highlightId: uuid("highlight_id")
    .notNull()
    .references(() => highlights.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// 동결(0행) — 위키 스텝은 D-2c에서 "페이지=뷰"로 대체됐고, 개념층은 이제 methods/tasks다.
// **읽지 말 것**: 과거 buildSystemPackage.conceptSlugs가 이 빈 테이블을 읽어 dedup이 무력화됐고
// 그것이 "11개 신규 개념 오제안"의 직접 원인이었다(spec §9 2026-07-24). 빈 테이블을 읽는 코드는
// 조용히 "없음"을 반환하기 때문에 실패가 드러나지 않는다.
// 남겨둔 이유는 되돌리기 비용과 별건 결정 — 삭제 경로(cleanup/dedupe/delete-paper)만 유지한다.
export const wikiPages = pgTable("wiki_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  type: text("type", { enum: ["paper", "concept", "entity"] }).notNull(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "set null" }),
  history: jsonb("history").$type<{ at: string; note: string }[]>().notNull().default([]),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const wikiLinks = pgTable(
  "wiki_links",
  {
    fromSlug: text("from_slug").notNull(),
    toSlug: text("to_slug").notNull(),
  },
  (t) => [primaryKey({ columns: [t.fromSlug, t.toSlug] })],
);

export const paperReception = pgTable("paper_reception", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  source: text("source", { enum: ["s2_context"] }).notNull(),
  text: text("text").notNull(),
  intent: text("intent"),
  // 인바운드 영향력 신호 — 종전엔 상위 30 샘플 정렬에만 쓰고 버렸다(스펙 §2.4 개선)
  isInfluential: boolean("is_influential").notNull().default(false),
  citingTitle: text("citing_title"),
  // 인용 엣지의 노드 조인 원천 (S2 응답에 이미 포함 — 추가 API 비용 없음)
  citingS2Id: text("citing_s2_id"),
  citingArxivId: text("citing_arxiv_id"),
  url: text("url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// 이 논문이 인용한 참고문헌 (S2 /references — 그래프 2.0 스펙 §3.1).
// citation 엣지의 원천: reception(무명 인용자 샘플)과 달리 코퍼스 내부 매칭이 실제로 잡힌다.
export const paperReferences = pgTable("paper_references", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  citedS2Id: text("cited_s2_id"),
  citedArxivId: text("cited_arxiv_id"),
  // S2 신호 보강(스펙 §2.4): intents 배열 전체 보존. (구 intent 단수 컬럼은 intents[0]와 동치라
  // W1-E24에서 제거 — 소비처는 intents[0] 직독.)
  // isInfluential은 S2 영향력 인용 분류기 출력(references fields에 추가 요청, 2.6절 백필).
  intents: jsonb("intents").$type<string[]>().notNull().default([]),
  isInfluential: boolean("is_influential").notNull().default(false),
  // §2.3 실체화 — 코퍼스 밖 스텁(이름·연도·인용수). 반정규화(빈틈 탐지는 group by cited_s2_id).
  citedTitle: text("cited_title"),
  citedYear: integer("cited_year"),
  citedAuthors: jsonb("cited_authors").$type<string[]>().notNull().default([]),
  citedCitationCount: integer("cited_citation_count"),
  citedOpenAccessPdfUrl: text("cited_open_access_pdf_url"),
  citedDoi: text("cited_doi"),
  // 참고문헌 출처: s2=S2 references API / pdf=PDF 서지 파싱 폴백(S2 공백 논문). 탭 소스 표기·재수확 스코프용.
  source: text("source", { enum: ["s2", "pdf"] }).notNull().default("s2"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// 방향 있는 인용 쌍의 1급 진실 (스펙 §2.7). edges의 citation 타입은 여기서 파생 재계산된다.
// 신원(citing→cited)은 결정론 3층 키로 확정 — LLM 무관. 복합 PK가 쌍 중복을 차단(서로게이트 id 금지
// — 이중 PK DDL 사고 전례).
export const citations = pgTable(
  "citations",
  {
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    tier: text("tier", { enum: ["load", "nominal"] }).notNull().default("nominal"),
    // 하중 근거 신호 스냅숏 { influential?, intents, mentionCount, sections, triangleImplied, matchKey, llmVerdict? }
    signals: jsonb("signals").$type<Record<string, unknown>>().notNull().default({}),
    origin: text("origin", { enum: ["local", "s2", "both"] }).notNull(),
    // auto=1·2층 키 확정 / pending=3층(퍼지) 제안 대기 / approved·rejected=사용자 판정 (§2.2)
    status: text("status", { enum: ["auto", "pending", "approved", "rejected"] }).notNull(),
    grade: integer("grade").notNull().default(0), // 하중 신호 개수 0~3 (시각 3등급, §3.3)
    createdAt: timestamp("created_at").notNull().defaultNow(),
    decidedAt: timestamp("decided_at"),
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId] })],
);

// 마커 매핑 증거 문장 (스펙 §2.3). 실패는 행 부재로 표현 — 연결(citations)은 독립 유지.
export const citationMentions = pgTable(
  "citation_mentions",
  {
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(), // 본문 등장 순서
    sentence: text("sentence").notNull(),
    section: text("section").notNull(), // method|experiment|related|intro|other (structure.ts 판정)
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId, t.ord] })],
);

// 인용 엣지의 LLM 영향 인사이트 (그래프 3.0 §5). 온디맨드 생성 + 영구 캐시.
// ⚠️ 동결(W1-E25): 생성 라우트(POST /api/insights)·소비(lineage select) 봉인 — D-2c에서
//   증거 문장 기반으로 부활 예정이라 테이블은 drop하지 않는다(스키마 잔존 허용).
// (citingId, citedId) 복합 PK가 방향 있는 쌍(인용자→피인용)의 중복 생성을 차단한다.
export const edgeInsights = pgTable(
  "edge_insights",
  {
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    insight: text("insight").notNull(),
    model: text("model").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId] })],
);

export const activityLog = pgTable("activity_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  // W1-E23: milestone_propose/decide 제거 — 이정표 제안 시스템 완전 철거(07-18i)의 미반영 잔재.
  // cwc_update = CWC 재수확이 바꾼 원천 설명 수(2026-08-04 층 분리). 컬럼은 평문 text라
  // 값 추가에 마이그레이션이 필요 없다.
  // "wiki_update"는 08-04 위키 생성기 삭제로 생산자가 0이 됐지만 **일부러 남긴다** — 같은 날
  // edges.type에서 "wiki"를 뺀 것과 반대 판단이라 근거를 적는다. edges는 재생성 가능한 캐시고
  // 잔존 행이 0이라 값을 빼도 잃는 과거가 없다. activity_log는 append-only 원장이고 동결 전
  // 페이지 생성이 남긴 wiki_update 행이 실측 97개 있다 — enum에서 빼면 실재하는 과거 행이
  // 타입상 읽을 수 없는 값이 된다. 즉 "생산자 0"은 원장에서 값을 뺄 근거가 되지 못한다.
  action: text("action", {
    enum: ["wiki_update", "graph_update", "embed", "cwc_update"],
  }).notNull(),
  detail: text("detail").notNull(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const embeddings = pgTable("embeddings", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" })
    .unique(),
  model: text("model").notNull(),
  // pgvector 대신 jsonb(number[]) — PGlite 테스트 호환 + 소규모(수백 편)엔 JS 코사인으로 충분
  vector: jsonb("vector").$type<number[]>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const edges = pgTable(
  "edges",
  {
    // paper↔paper 무방향 엣지. 삽입 시 srcId <= dstId를 보장해 (A,B)==(B,A) 중복을 막는다.
    // 이 불변식은 아래 CHECK 제약으로 DB가 강제한다 (앱 코드는 orderedPair로 정렬해 넣음).
    srcId: uuid("src_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    dstId: uuid("dst_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    // W1-E22: "citation" 제거 — 07-18h 캐시 폐지(citations 단일 원천화) 후 잔존 행 0 확인.
    // 08-04: "wiki" 제거 — 위키 동결로 생산자(wikiCorefEdges) 소멸, 실DB 잔존 행 0 확인.
    // 이 enum은 drizzle의 TS 전용 좁힘이다 — 컬럼은 plain text이고 DB에 CHECK도 PG enum도 없다
    // (실측: \d+ edges의 제약은 edges_ordered 하나. 0004 생성 DDL도 "type" text NOT NULL).
    // 따라서 값을 빼도 마이그레이션이 필요 없다 — W1-E22의 "citation" 제거도 0024·0027이 잔존
    // 행만 DELETE했을 뿐 ALTER는 없었다. 이번엔 잔존 행이 0이라 DELETE조차 불요.
    type: text("type", { enum: ["semantic"] }).notNull(),
    weight: integer("weight").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.srcId, t.dstId, t.type] }),
    check("edges_ordered", sql`${t.srcId} <= ${t.dstId}`),
  ],
);

// (구 이정표 제안 시스템(milestone_proposals·evaluation_runs)은 07-18 완전 철거 —
//  D-1 동결 이후 사용자 결정 "걷어내자". 데이터 백업 storage/backup-milestones-2026-07-18.sql,
//  0025 drop. papers.isMilestone 수기 큐레이션 플래그와 지도 표시는 존치.
//  추천 시스템은 별도 방향으로 재논의 — 미결(구 ROADMAP.md는 2026-09-24 삭제, 후보 목록은 ARCHITECTURE §5).)

// ── CWC 분류·자원 (E-1 §2). 계층은 cwcId 문자열로 연결(스냅샷 동기화 대상). ──
export const areas = pgTable("areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
});

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").unique(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  // CWC 원천의 정직한 사본 — 재수확이 덮어쓴다. 여기에 우리 글을 쓰면 다음 cwc 수확 회차에 사라진다.
  // 우리 층(재수확 불가침)은 이 테이블이 아니라 entity_sections의 `definition` 절이다.
  // 읽기는 classify/entity-description.ts만 거친다(구 curated_description 컬럼은 0040에서 이관·제거).
  description: text("description"),
  areaCwcId: text("area_cwc_id"),
  parentCwcId: text("parent_cwc_id"),
  level: integer("level").notNull().default(0),
  cwcPaperCount: integer("cwc_paper_count"),
  // 어휘 출처(§5e): cwc=CWC 수확 / approved=사용자 인박스 승인 확장. 재수확은 cwc행만 교체(가드레일 ③).
  origin: text("origin", { enum: ["cwc", "approved"] }).notNull().default("cwc"),
});

export const paperTasks = pgTable("paper_tasks", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  // 지도 섹터 배치용 주 태스크. 자동 결정(2026-09-20): CWC 응답 첫 태스크, CWC가 아무것도 못 붙이면
  // 노트 연결 제안의 첫 자동 링크(note-channels insertAutoLink). 사람이 바꾸는 자리는 논문 페이지
  // (POST /api/papers/[id]/primary-task)뿐이고, 재수확 우선순위는 manual > cwc > note_auto다.
  isPrimary: boolean("is_primary").notNull().default(false),
  // 출처 구분 — cwc=CWC 재수확 / manual=사용자 /api/classify 승인. 재수확은 cwc 행만 교체.
  // note_auto = Pass B 기존 어휘 링크 자동 적용(§5f #1 — 사람 승인 아님·재수확 보존)
  source: text("source", { enum: ["cwc", "manual", "note_auto"] }).notNull().default("cwc"),
  // 이 링크의 근거 인용(Pass B가 노트에서 찍은 문장들). null = 저장 전 링크(cwc 전부·구 note_auto —
  // 복구는 SUGGEST_PROMPT_VERSION 재실행) — 발췌 수집(enrich-excerpts.ts)이 이걸 좌표로 쓰고 없으면 이름
  // 재매칭으로 폴백한다. []와 null을 가르지 않는다(둘 다 "쓸 인용 없음").
  quotes: jsonb("quotes").$type<string[]>(),
}, (t) => [primaryKey({ columns: [t.paperId, t.taskId] })]);

// origin=promoted(mentions 승격, E-3)는 cwcId null — CWC 시드와 공존.
export const methods = pgTable("methods", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").unique(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  fullName: text("full_name"),
  // CWC 원천의 정직한 사본 — 재수확이 덮어쓴다(promoted 41종은 cwcId null이라 재수확 대상 밖).
  // 우리 층은 위 tasks.description과 같은 자리 — entity_sections의 `definition` 절이다.
  description: text("description"),
  areaCwcId: text("area_cwc_id"),
  introducedYear: integer("introduced_year"),
  sourcePaperArxivId: text("source_paper_arxiv_id"),
  codeSnippetUrl: text("code_snippet_url"),
  imageUrl: text("image_url"),
  // origin = 이 **어휘**가 어디서 왔는가: cwc 시드 / promoted(mentions 승격, E-3) / auto(노트 연결
  // 제안 자동 승인 — 개념 층 §2.1 3갈래의 셋째). 아래 created_by(누가 만들었는가)와 축이 다르다 —
  // origin은 카탈로그 층의 출처고 created_by는 계보의 주체다(promoted는 origin=promoted ∧ created_by=user).
  origin: text("origin", { enum: ["cwc", "promoted", "auto"] }).notNull().default("cwc"),
  // discarded = 큐레이터 폐기 제안을 사람이 적용한 상태(개념 층 §3.2). merged와 **다른 값**인 이유:
  // merged는 "다른 개념으로 합쳐졌다"라 merged_into_id로 리다이렉트가 서지만, discarded는 갈 곳이
  // 없다(잘못 만들어진 개념). 두 값을 합치면 리다이렉트 대상 없는 merged 행이 생겨 페이지가 깨진다.
  status: text("status", { enum: ["active", "pending", "merged", "discarded"] }).notNull().default("active"),
  // 표기 변형·병합된 개념 slug 흡수(mergeMethod가 채움). authors.aliases 패턴 동형.
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  // ── 계보(개념 층 §2.2) — "이 개념은 어디서 왔는가"를 개념 페이지가 한 줄로 답하기 위한 재료 ──
  // created_at이 **여기서 처음 생긴다**(0012 CREATE TABLE에 없었다). 기존 147행은 마이그레이션의
  // default now()로 **적용 시각**을 받는다 — 진짜 생성 시각이 아니다.
  // 0050에서 이 컬럼의 큐레이터 쪽 역할이 바뀌었다: fresh 갈래의 **기준**이 아니라 그 갈래 안의
  // **정렬 축**이다(아래 curated_at 도크). 구 정의("지난 ok 회차 이후 생성")는 이 값이 이주 시각인
  // 147행을 첫 회차에 통째로 새 개념으로 신고하는 문제가 있어 "첫 회차는 fresh 빈 배열"(R4)이라는
  // 예외를 달고 있었는데, 기준이 노출 여부로 옮겨가면서 그 예외도 함께 사라졌다 — 이주 시각을 받은
  // 행들은 그냥 "가장 오래된 것"이 되어 앞줄에 서고, 카드에 실리는 순간 줄에서 빠진다.
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // 만든 **주체**. cwc=시드 · auto=노트 연결 제안 자동 승인(§2.1 3갈래) · user=사람(멘션 승격·수동).
  // origin(어휘 출처)과 축이 다르다 — 위 origin 컬럼 주석 참고.
  createdBy: text("created_by", { enum: ["cwc", "auto", "user"] }).notNull().default("cwc"),
  // 이 개념이 **처음 나온 논문**. null = 모른다(CWC 시드·인박스 행이 없는 개념) — 지어내지 않는다.
  // 논문이 지워져도 개념은 살아야 하므로 set null(cascade 아님).
  firstPaperId: uuid("first_paper_id").references(() => papers.id, { onDelete: "set null" }),
  // 만든 이유 한 줄(자동 승인 경로의 인박스 payload.reason 사본). 계보 블록이 그대로 보여 준다.
  createdReason: text("created_reason"),
  // 병합의 도착지(mergeMethod가 채운다 — T2). status='merged' 행의 페이지는 이 slug로 redirect하고
  // (현행은 notFound), 되돌리기(§3.3)가 이 포인터를 지운다. 개념은 지워지지 않으므로 set null.
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => methods.id, { onDelete: "set null" }),
  // 이 개념이 **마지막으로 큐레이터 카드에 실린** 시각(0050). null = 한 번도 안 실렸다.
  // 후보 묶음 정의가 여기 걸려 있다(candidates.ts): fresh = `curated_at is null`(생성 시각이 아니라
  // **노출 여부**가 새로움의 기준이다 — 구 정의는 "지난 ok 회차 이후 생성"이라, 그 주에 상한 30에
  // 밀려 카드에 못 실린 새 개념이 다음 주에는 fresh가 아니게 되어 큐레이션에서 영영 사라졌다),
  // recheck(다시 볼 개념 — 구 single) = `curated_at is not null` ∧ **개별로 본 적이 없거나 그 뒤 본문이 바뀐 것**
  // (아래 `curated_text_hash`가 null이거나 지금 지문과 다르다)을 `curated_at` 오름차순(가장 오래 안 보인 것부터).
  // 논문 편수는 조건이 아니다(10-05 — 다시 보는 계기는 근거 수가 아니라 내용의 변화).
  // 갱신은 **호출 성공 뒤**에만 한다(runCurate) — 부르지도 못한 회차가 노출을 기록하면 같은 굶김이
  // 다른 이름으로 돌아온다.
  curatedAt: timestamp("curated_at"),
  // **개별 카드**(fresh·recheck)로 마지막에 실렸을 때의 본문 지문(0066) — `method_embeddings.text_hash`의 그 시점 값
  // (쌍 기억 `curate_pair_verdicts`가 쓰는 것과 같은 좌표), 임베딩 행이 없었으면 빈 문자열(candidates.ts `NO_TEXT_HASH`).
  // null = 아직 개별 기록이 없다(한 번도 안 실렸거나, **쌍 카드로만** 실렸거나, 이 칸이 생기기 전에 실렸다) — 그래서 백필하지 않는다.
  // 쌍 카드는 "이 둘이 같은가"만 묻고 개념 하나(이름·좁음·파편)는 보지 않으므로 쌍 도장은 이 칸을 건드리지 않는다.
  // recheck가 이 값을 지금 지문과 견줘 **달라졌을 때만** 다시 싣는다 — 답이 바뀔 수 없으면 다시 묻지 않는다.
  curatedTextHash: text("curated_text_hash"),
});

export const paperMethods = pgTable("paper_methods", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  methodId: uuid("method_id").notNull().references(() => methods.id, { onDelete: "cascade" }),
  // note_auto = Pass B 기존 어휘 링크 자동 적용(§5f #1 — 사람 승인 아님·재수확 보존)
  source: text("source", { enum: ["cwc", "mentions", "note", "note_auto"] }).notNull().default("cwc"),
  // 이 링크의 근거 인용(Pass B가 노트에서 찍은 문장들). null = 저장 전 링크(cwc 전부·구 note_auto —
  // 복구는 SUGGEST_PROMPT_VERSION 재실행) — 발췌 수집(enrich-excerpts.ts)이 이걸 좌표로 쓰고 없으면 이름
  // 재매칭으로 폴백한다. []와 null을 가르지 않는다(둘 다 "쓸 인용 없음").
  quotes: jsonb("quotes").$type<string[]>(),
}, (t) => [primaryKey({ columns: [t.paperId, t.methodId] })]);

// ── 개념 층 원장(2026-09-20 설계 §3.3) — 큐레이터의 병합·개명·분리·폐기·되돌리기 한 줄기 ──
/** 원장 동작 어휘. revert가 값 자리에 **처음부터** 있는 것은 entity_revisions.action의 선례와 같은
 *  판단이다(되돌리기를 나중에 넣을 때 "무엇으로 구분해 남길지"를 다시 설계하지 않는다). */
export const METHOD_REVISION_ACTIONS = ["merge", "rename", "split", "discard", "revert"] as const;
export type MethodRevisionAction = (typeof METHOD_REVISION_ACTIONS)[number];
/** 원장 상태. applied=자동 적용됨(되돌리기 가능) · proposed=제안(분리·폐기, 또는 안전장치로 강등된
 *  병합·개명) · dismissed=사람이 무시 · reverted=되돌려짐(reverted_by가 그 revert 행을 가리킨다). */
export const METHOD_REVISION_STATUSES = ["applied", "proposed", "dismissed", "reverted"] as const;
export type MethodRevisionStatus = (typeof METHOD_REVISION_STATUSES)[number];

// 개념 임베딩(§3.1) — 큐레이터 후보 셋째 갈래(이웃 쌍)의 재료. 벡터를 jsonb로 두는 이유는 pgvector
// 미도입이다: 실측 147종 규모에서 코사인은 JS로 전량 계산해도 싸고(O(n²)=약 1만 쌍), 확장자 설치가
// 실DB 운영 조건을 바꾸지 않는다. text_hash는 **재임베딩 게이트**다 — 이름+정의 절이 안 바뀌었으면
// Ollama를 부르지 않는다(embed 호출은 러너에서만 일어난다).
export const methodEmbeddings = pgTable("method_embeddings", {
  methodId: uuid("method_id").primaryKey().references(() => methods.id, { onDelete: "cascade" }),
  model: text("model").notNull(), // 모델이 바뀌면 벡터는 비교 불가 — 이 값이 다르면 이웃 쌍에서 뺀다(T4)
  vector: jsonb("vector").$type<number[]>().notNull(),
  textHash: text("text_hash").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // defaultNow는 insert 전용 — upsert는 손으로 채운다
});

// 큐레이터 원장(§3.3) — 병합·개명이 **자동 적용**이라 되돌리기의 재료가 DB에 남아야 한다.
// entity_revisions(절 이력)와 합치지 않은 이유: 저쪽은 section_key가 notNull인 **절 단위** 이력이고
// 여기는 개념 단위 동작이다(표 통합은 스펙 §6 이월). 개념 페이지는 둘을 한 타임라인으로 **읽기에서만**
// 합친다(T9 loadConceptTimeline).
export const methodRevisions = pgTable("method_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 동작의 **대상**. merge는 from(사라지는 쪽)을 적는다 — 되돌리기가 살려야 하는 행이 그쪽이다.
  methodId: uuid("method_id").notNull().references(() => methods.id, { onDelete: "cascade" }),
  action: text("action", { enum: METHOD_REVISION_ACTIONS }).notNull(),
  status: text("status", { enum: METHOD_REVISION_STATUSES }).notNull(),
  // llm=큐레이터 · user=사람(제안 적용·되돌리기). 안전장치(§3.2 userTouched)가 이 값을 읽는다 —
  // 사람이 만진 개념은 자동 적용 대상에서 제안으로 강등된다.
  actor: text("actor", { enum: ["llm", "user"] }).notNull(),
  // 동작 전/후 스냅숏(형상은 동작마다 다르다 — R8 정본: merge는 before {fromName,fromSlug,toName}·after {to,toName}, rename은 {name,aliases}).
  // 타입을 좁히지 않는 것이 의도다: 다섯 동작의 합집합을 타입으로 세우면 소비처가 전부 분기해야 하고,
  // 실제 독자(T6 되돌리기·T9 타임라인)는 자기 action에서만 읽는다.
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"), // 화면 이력에 그대로 실린다(한국어 한 줄)
  // 되돌리기의 재료(§3.3): merge면 이관한 paper_id 목록·옮긴 절 키·추가한 별칭, rename이면 옛 이름·별칭.
  evidence: jsonb("evidence"),
  // 이 행을 되돌린 revert 행. 기관 원장(institution_alias_revisions.reverted_by_id) 동형 —
  // revert의 revert는 409라 사슬이 2단을 넘지 않는다.
  revertedBy: uuid("reverted_by").references((): AnyPgColumn => methodRevisions.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // 개념 페이지 타임라인(개념 하나 · 시간 내림차순) — entity_revisions_entity_created_idx 동형.
  index("method_revisions_method_created_idx").on(t.methodId, t.createdAt),
  // /status 제안 카드(status='proposed' 전량 · 최신순) — listProposals(T6)의 유일한 조회.
  index("method_revisions_status_created_idx").on(t.status, t.createdAt),
]);

// 쌍 판정 기억(0050) — "이 둘은 다른 개념이다"를 원장에 남긴다. 없으면 이웃 쌍은 **매주 재상정**된다:
// 병합이 아니라는 답은 method_revisions에 아무 행도 남기지 않으므로(원장은 변경만 적는다) 다음 회차의
// collectCandidates가 같은 쌍을 같은 유사도로 다시 뽑고, 쌍이 묶음 상한을 채우면 새 개념·단일이
// 영영 못 들어온다(09-20 첫 회차 실측: 이웃 쌍 4건이 넷 다 "다른 개념"으로 판정됐고 흔적이 남지 않았다).
//
// 해시 두 개를 함께 두는 것이 이 표의 핵심이다: 판정은 **그때 그 두 텍스트**에 대한 것이지 두 id에
// 대한 영구 선고가 아니다. 개념의 이름·정의가 바뀌면(= method_embeddings.text_hash가 바뀌면) 판정의
// 근거가 사라지므로 그 쌍은 다시 후보가 된다 — text_hash를 재임베딩 게이트로 쓰는 것과 같은 좌표다.
//
// verdict는 지금 "distinct" 하나뿐이다. 값 하나짜리 어휘를 두는 이유는 병합을 여기 적지 않기
// 때문이다 — 병합은 method_revisions가 되돌릴 수 있는 형태로 이미 적고, 합쳐진 개념은 status로
// 후보에서 빠진다. 이 표가 답하는 질문은 "아무 일도 일어나지 않은 쌍을 다시 물을 것인가" 하나다.
export const curatePairVerdicts = pgTable("curate_pair_verdicts", {
  // 방향 정규화는 **id 문자열 순서**다(a_id < b_id). 후보 쪽 표기 순서(slug)와 일부러 다르다:
  // slug는 개명으로 바뀌고 그러면 같은 쌍이 두 행으로 갈린다. id는 불변이라 pk의 좌표로 옳다.
  aId: uuid("a_id").notNull().references((): AnyPgColumn => methods.id, { onDelete: "cascade" }),
  bId: uuid("b_id").notNull().references((): AnyPgColumn => methods.id, { onDelete: "cascade" }),
  // 판정 시점의 method_embeddings.text_hash(각각 a_id·b_id의 것). 둘 다 그대로여야 판정이 유효하다.
  textHashA: text("text_hash_a").notNull(),
  textHashB: text("text_hash_b").notNull(),
  verdict: text("verdict", { enum: ["distinct"] }).notNull(),
  // **마지막 판정 시각**이다(생성 시각이 아니다) — 해시가 바뀌어 재상정된 쌍이 다시 distinct로
  // 판정되면 upsert가 이 값을 지금으로 민다(run.ts rememberDistinctPairs). 행이 하나뿐인 표라
  // 이력이 아니라 "언제 마지막으로 이 답을 받았나"를 답하는 칸이다. defaultNow는 insert 전용 —
  // upsert의 갱신 경로는 손으로 채운다(method_embeddings.updated_at과 같은 규율).
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.aId, t.bId] })]);

// ── 벤치마크·데이터셋 — 개념(methods)·분야(tasks)와 나란한 세 번째 엔티티(2026-08-12 설계 §3) ──
// 별도 kind로 세우는 이유: 개념 카탈로그에 벤치마크를 넣으면 카탈로그 오염 문제 자체가 사라지지
// 않고 번진다(§5e/§5f 미결 — 보류 5건 MMLU·HumanEval·BIG-bench·C4·SWE-bench의 종착지가 여기다).
// 절·이력·편집은 새 테이블 없이 다형 저장소(entity_sections/entity_revisions)의
// entityKind='benchmark'를 재사용한다 — 이 테이블은 정체성·링크 카드만 담는다.

// links 카드의 kind 어휘 — 값·타입 한 줄(SECTION_KEYS 선례·같은 이유): 링크 파서의 런타임 kind
// 검증이 값 배열을 필요로 하는데, 타입에서는 값을 못 뽑아 리터럴 재선언(= 어휘 두 벌)이 강제된다.
// jsonb 안 필드라 값을 늘려도 DDL 불변.
export const BENCHMARK_LINK_KINDS = ["official", "hf", "github", "paper"] as const;

export const benchmarks = pgTable("benchmarks", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // 원 표기 보존("AIME 2024") — 정규화는 slug의 몫, 화면은 이걸 쓴다
  // 소문자 kebab("aime-2024") — 개념 slug 관례 그대로. CWC benchmark_dataset 문자열의 표기 변형이
  // 시드 정규화(§4)를 거쳐 여기서 한 행으로 접힌다.
  slug: text("slug").notNull().unique(),
  // 표기 변형·병합된 벤치마크 slug 흡수(methods.aliases 동형) — 병합은 행 삭제가 아니라
  // status='merged'라 옛 이름이 여기로 온다. notNull·[] 기본도 동형이다 — links의 null("미탐색")과
  // 달리 aliases의 null에는 []와 다른 뜻이 없어, 두 상태를 두면 하류가 전부 `?? []`를 강제당한다.
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  // 어휘 출처: cwc = papers.benchmark_dataset 시드 / promoted = 노트 언급 승격(methods.origin 동형).
  origin: text("origin", { enum: ["cwc", "promoted"] }).notNull(),
  // merged = 병합의 잔존 행(개념 mergeMethod 동형 — 지우면 링크·이력의 출처가 끊긴다).
  status: text("status", { enum: ["active", "merged"] }).notNull().default("active"),
  // HF dataset id — 정경 식별자 앵커(authors.s2AuthorId 동형: unique·null 허용). 이름이 갈라져도
  // ("AIME 2024" vs "AIME24") 같은 HF id면 같은 벤치마크다 — dedup 게이트가 이 컬럼을 본다.
  // null = Pass D가 아직 못 찾았거나 HF에 없는 벤치마크(둘을 가르지 않는다 — links가 null이면 미탐색).
  hfId: text("hf_id").unique(),
  // 절 보강이 hfId를 **웹에서 찾아본** 마지막 시각(10-05) — "찾아봤지만 없었다"·"다른 벤치마크가 선점해 포기"를 적는 칸이다.
  // 이 칸이 없던 동안 links만 찬 벤치마크(실DB 44종)가 보강 때마다 같은 검색을 되풀이했다. 채웠을 때도 같이 찍는다.
  // null = 아직 찾아본 적 없음. 읽는 곳: src/notes/run-enrich.ts benchmarkNeedsLinkSearch(재확인 간격 BENCH_HF_RECHECK_DAYS).
  hfCheckedAt: timestamp("hf_checked_at"),
  // 원본 링크 카드(공식 페이지·HF·GitHub·원 논문). null = 아직 안 채워짐 — 미탐색이든 "탐색했는데
  // 못 찾음"이든 null이다: 인입(ingest-enrich.ts)이 빈 배열을 **저장하지 않는다**. []가 남으면 아래
  // "비어 있을 때만" 가드가 그 행을 영구히 채워진 것으로 보아 이후 탐색 성공이 못 들어온다(링크
  // quotes의 [] 금지와 같은 함정 — approve-suggestion.ts quotesOf). 인입은 **비어 있을 때만 채운다**
  // (사람 확인을 거친 값을 나중 LLM 출력이 덮는 경로를 안 만든다, §5 인입 규칙).
  // reason 필수는 DB가 아니라 **파서가 강제**한다(jsonb에 CHECK가 없다) — 근거 없는 링크는
  // 파서가 버린다(quotes의 "근거 없는 링크는 파서가 버림"과 같은 강제).
  links: jsonb("links").$type<{ kind: (typeof BENCHMARK_LINK_KINDS)[number]; url: string; reason: string }[]>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const paperBenchmarks = pgTable("paper_benchmarks", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
  // cwc = papers.benchmark_dataset 시드 / note = Pass B 신규 제안 승인 / manual = 사용자.
  // note_auto = Pass B 기존 어휘 링크 자동 적용(§5f #1 — 사람 승인 아님·재수확 보존, paper_methods 동형).
  source: text("source", { enum: ["cwc", "note", "note_auto", "manual"] }).notNull(),
  // 이 링크의 근거 인용(Pass B가 노트에서 찍은 문장들) — 개념 링크와 동형(paper_methods.quotes 주석의
  // 계약 그대로): null = 저장 전 링크(cwc 전부) — 발췌 수집(enrich-excerpts.ts)이 이걸 좌표로 쓰고
  // 없으면 이름 재매칭으로 폴백한다. []와 null을 가르지 않는다(둘 다 "쓸 인용 없음").
  quotes: jsonb("quotes").$type<string[]>(),
}, (t) => [primaryKey({ columns: [t.paperId, t.benchmarkId] })]);

// 순위 관측 이력(10-03): CWC 수확이 논문의 best_rank·bench_evals를 수확 회차마다(매일 회차 — 회차 크기 = ⌈대상 ÷ 목표 최대
// 나이⌉(src/jobs/coverage.ts, cwc 7일) · 10-03까지는 30편 순환이라 논문당 3주에 한 번이었다) 교체하므로 "지난번에 몇 위였나"가 남지 않았다.
// 지난 관측은 다른 곳에서 다시 만들 수 없는 원천이다 — 파생값(별 속도·순위 변화)은 저장하지 않고 읽는 쪽이 계산한다.
// 수확 한 번 = 한 점(bestRank·benchmarkDataset·benchEvals 그 시점 값 — 원문 jsonb 보존 관례, papers.bench_evals와 같은 형상).
// paper_events.rank_change(best_rank가 **좋아진** 순간만, 첫 진입 비방출)와 다르다: 그쪽은 소식, 이쪽은 시계열이다.
// FK cascade(논문이 지워지면 이력도). 24시간 안의 재관측은 점을 더하지 않는다. 삭제 경로 없음.
export const paperRankHistory = pgTable("paper_rank_history", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  observedAt: timestamp("observed_at").notNull(),
  bestRank: integer("best_rank"),
  benchmarkDataset: text("benchmark_dataset"),
  benchEvals: jsonb("bench_evals"), // BenchEval[] | null — papers.benchEvals와 같은 타입 표기를 따른다
}, (t) => [primaryKey({ columns: [t.paperId, t.observedAt] })]);

// 인용 수 관측 이력(10-23 혜성 2묶음 — 인용 속도의 재료): repo_star_history와 같은 꼴. papers.citation_count는 갱신마다 덮여
// "지난번 몇 회 인용"이 남지 않았다 — 지난 관측은 다른 곳에서 다시 만들 수 없는 원천이다(속도는 저장하지 않고 읽는 쪽이 계산 —
// src/graph/citation-velocity.ts). 인용 수를 쓰는 모든 지점(인입 metadata·S2 재수확·폴백 S2 채움)이 갱신 직후 한 행을 넣는다
// (src/ingest/citation-history.ts). observed_at = 관측 날의 UTC 자정 — 같은 날 두 번이면 덮어쓴다(onConflictDoUpdate).
// FK cascade(논문이 지워지면 이력도). 삭제 경로 없음. 0072가 지금 citation_count를 s2_fetched_at(없으면 created_at) 날로 첫 행 백필.
export const paperCitationHistory = pgTable("paper_citation_history", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  observedAt: timestamp("observed_at").notNull(),
  citationCount: integer("citation_count").notNull(),
}, (t) => [primaryKey({ columns: [t.paperId, t.observedAt] })]);

export const paperRepos = pgTable("paper_repos", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  owner: text("owner"),
  name: text("name"),
  stars: integer("stars"),
  isOfficial: boolean("is_official").notNull().default(false),
  trendingScore: doublePrecision("trending_score"),
});

// HF 아티팩트 — 원천은 응답 최상위 hf_models/hf_datasets/hf_spaces(07-15 실측). raw에 원문 보존.
export const paperArtifacts = pgTable("paper_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  kind: text("kind"),
  hfId: text("hf_id"),
  url: text("url"),
  raw: jsonb("raw"),
});

// ── 앵커 묶음(2026-09-24 스펙 §2) — 사용자가 고른 개념·태스크 ≤6(A1). 이 표가 **유일한 저장**이다 ──
// 소속·색·유사도는 저장하지 않는다(A7 · 가드레일 ① 파생 사본 금지). src/anchors/load.ts가 읽을 때마다 계산한다.
// entity_id에 FK를 걸지 않는 이유(R1·A10): 큐레이터 병합이 앵커 개념을 삼키면 anchors 행을 to로 옮겨야 한다.
// 그 이전은 병합과 같은 트랜잭션에서 병합 직후에 돈다(T4). FK/cascade를 걸면 그 순서를 DB가 대신 정해 버린다.
// 대상이 사라진 행은 로더가 noMaterial로 보이고, 범례가 [내리기]를 준다. 상한 6은 DB 제약이 아니라 API 검증이다(store.addAnchor).
// def_vector = task 앵커의 이름+설명 임베딩이다. 큐레이션 회차 ①이 store.setTaskAnchorDef로 채우고, 웹은 Ollama를 부르지 않는다.
// method 앵커는 null로 두고 method_embeddings를 읽는다(같은 사실 두 벌 금지). def_model이 논문 임베딩 모델과 다르면 로더가 무시한다.
export const anchors = pgTable("anchors", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: ANCHOR_KINDS }).notNull(),
  entityId: uuid("entity_id").notNull(),
  // 0..5 연속(저장소가 삭제 시 당긴다). 색 = hueForPosition(position)이고, sims 열 순서도 이 값 오름차순이다(R2).
  position: integer("position").notNull().default(0),
  defVector: jsonb("def_vector").$type<number[]>(),
  defModel: text("def_model"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("anchors_kind_entity_uq").on(t.kind, t.entityId)]);
export type AnchorRow = typeof anchors.$inferSelect;

// 하늘의 앵커 순서(지도 보기 구조 2026-11-18 — 사용자 결정: 계보의 인용 기준 순서를 하늘 칸·앵커 칩·범례·사람 목록 절·출처 물줄기가 함께 쓴다).
// 행 하나(slot "sky"). 색(anchors.position)과는 다른 일이다 — 색은 목록 순서, 자리는 이 순서. 앵커 집합(anchor_set — 행 id·가리키는 엔티티의
// 서명)이 바뀔 때만 다시 정한다(src/graph/anchor-order.ts decideSkyOrder — 인용이 늘었다고 하늘이 돌지 않게). previous = 바로 앞 순서(id·그때
// 이름 — 바뀐 날 알림 한 줄의 재료). 쓰는 곳은 src/anchors/sky-order-store.ts 하나다(지도·앵커 관리 페이지가 읽을 때 집합이 바뀌었으면 그 자리에서).
export const anchorSkyOrder = pgTable("anchor_sky_order", {
  slot: text("slot").primaryKey(),
  anchorIds: jsonb("anchor_ids").$type<string[]>().notNull(),
  names: jsonb("names").$type<string[]>().notNull(),
  anchorSet: text("anchor_set").notNull(),
  previous: jsonb("previous").$type<{ id: string; name: string }[]>(),
  computedAt: timestamp("computed_at").notNull().defaultNow(),
});

// 분류 인박스: kind는 **노트 연결 제안 3종**(note_task/concept/benchmark_link)뿐이다 — 정본 목록은 src/notes/note-channels.ts
// NOTE_INBOX_KINDS(context-package.test가 이 enum과의 동일성을 핀). 구 5종(unmapped_task·unclassified_paper·split/merge_proposal·
// note_area_suggest)은 앵커 묶음에서 은퇴: 0053이 행을 지우고 T9가 enum을 좁혔다(text enum이라 DDL 없음 — 0054는 표 DROP만).
export const classifyInbox = pgTable("classify_inbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", {
    enum: ["note_task_link", "note_concept_link", "note_benchmark_link"],
  }).notNull(),
  payload: jsonb("payload").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ── H-1 §3 — 논문 정리 노트(가드레일 §6.5 ④의 명문화된 예외: 비싼 산출물 캐시, attentionCross 전례) ──
// 페이지=뷰 원칙: 저장은 구조화 섹션+앵커뿐, 렌더는 조립(note-view). 원문 변경 감지=sourceHash,
// 체계 스냅숏=contextSnapshot(§1 — 부분 무효화 판정 재료). "노트 없는 ready 논문"이 곧 생성 큐(무저장 파생).
export const paperNotes = pgTable("paper_notes", {
  paperId: uuid("paper_id")
    .primaryKey()
    .references(() => papers.id, { onDelete: "cascade" }),
  sections: jsonb("sections").notNull(), // NoteSections — 섹션 11종 {md, anchors[], status}
  signals: jsonb("signals").notNull(), // NoteSignals — Pass B 입력(개념·방법 후보·핵심 문제 요약)
  contextSnapshot: jsonb("context_snapshot").notNull(), // {areaSlugs, taskCount, conceptCount} 등 체계 요약
  model: text("model").notNull(), // 생성 모델(§4b — 재현성·하향 실측 재료)
  // 생성 추론 강도(claude -p --effort). model과 같은 재현성 재료지만 **nullable**인 이유는 도입 시점 때문이다:
  // effort 도입 전에 만들어진 노트는 러너가 effort를 넘기지 않았으므로 "미기록"이 사실이고, 백필하면
  // 쓰지 않은 effort를 쓴 것처럼 속인다. NULL = 미기록, 그 외 = 그때 실제로 넘긴 값('cli-default' 포함).
  // 'cli-default' 센티널은 model과 같은 관례(claude-args.ts CLI_DEFAULT) — "정책이 null이라 CLI 기본을 썼다"는
  // 기록이지 "안 남겼다"가 아니다. 이 구분이 있어야 "effort를 올렸더니 노트가 나아졌나"를 노트 단위로 비교한다.
  // 값 domain은 llm_policy.claude_effort·job_policy.effort와 같다(low|medium|high|xhigh|max) + 'cli-default'.
  // ⚠ 정책 쪽 effort(llm_policy.claude_effort·job_policy.effort)와 이름은 같지만 **NULL의 뜻이 정반대다**: 저기서 NULL은 "플래그 미전달"이고,
  //   그 NULL이 여기로 올 때는 'cli-default'로 착지한다. 여기 NULL은 오직 "이 컬럼 생기기 전 노트"다.
  //   두 컬럼을 같은 규약으로 묶거나 한쪽을 다른 쪽으로 정규화하면 provenance가 조용히 망가진다.
  effort: text("effort"),
  promptVersion: text("prompt_version").notNull(), // Pass A 프롬프트 버전 — 개정 시 노트 재생성 판정(§7)
  // Pass B(분류 제안)를 어느 버전이 처리했는가. B는 paper_notes에 산출물을 쓰지 않지만(제안은 classify_inbox·
  // paper_tasks/paper_methods로 간다) **입력이 곧 이 노트**(signals + 섹션 요약)라, "이 노트를 어느 B가 처리했나"는
  // 노트 옆에 두는 것이 맞다(별도 테이블은 과함). nullable인 이유는 두 가지 상태를 같은 칸으로 표현하기 때문:
  //   null = 아직 B가 처리 안 함(신규 노트) 또는 Pass A 재실행으로 무효화됨(ingestNote가 null로 리셋 —
  //   노트가 바뀌면 그 노트에 대한 B 결과도 낡은 것이다). → B 대상 판정은 `suggestVersion !== SUGGEST_PROMPT_VERSION` 하나로 끝난다.
  //   (0048에서 물리 컬럼을 pass_b_version → suggest_version으로 rename했고, TS 심볼도 T7에서 함께
  //    suggestVersion으로 옮겼다 — 이름은 이제 양쪽이 같다.)
  suggestVersion: text("suggest_version"),
  sourceHash: text("source_hash").notNull(), // fullText sha256 — 원문 변경 무효화
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // 재생성 추적(H-2 설계 노트) — Pass A upsert가 갱신
});

// ── E-4 §5 — 주목 교차 캐시(가드레일 §6.5 예외 1테이블) ──────────────────────
// 내 highlights.text ↔ 세상 문장(paperReception ∪ citation_mentions)의 근접 매칭 결과.
// 가드레일 예외 사유: 허브 하이라이트 교차 배지(내 밑줄 ↔ S2 문맥 근접 매칭)가 매 렌더 수천 쌍을
// 계산하기엔 무거워 논문 스코프 캐시 1개를 허용한다("세상의 밑줄" 리더 토글은 07-17 폐지 — 근거는
// 허브 교차 배지로 이관). 원문은 저장하지 않고 refId로 참조만(source가 reception|mention 구분).
// highlights가 바뀐 논문만 lazy 재계산(ensureCrossFor — 전량 교체). 논문 삭제 시 cascade.
export const attentionCross = pgTable("attention_cross", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  highlightId: uuid("highlight_id").notNull().references(() => highlights.id, { onDelete: "cascade" }),
  source: text("source", { enum: ["reception", "mention", "sentinel"] }).notNull(),
  refId: text("ref_id").notNull(), // reception.id 또는 mention 합성 키(citedId:ord) — 원문 참조; sentinel 행은 'none'
  score: doublePrecision("score").notNull(),
  // 신선도 판정용 — 이 캐시를 만든 시점의 논문 하이라이트 총수(무매치 하이라이트 포함).
  // createdAt 타임스탬프 동률(같은 ms 추가)이 add/delete를 놓치는 회귀를 count 비교가 막는다.
  hlCount: integer("hl_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // 동시 재계산 중복 차단: (paperId, highlightId, source, refId) 논리 키는 물리 유일.
  unique("attention_cross_logical_key").on(t.paperId, t.highlightId, t.source, t.refId),
]);

/** LLM 공급자 어휘(2026-09-17 이중화 설계 §3) — 리터럴 원천·가드(isLlmProvider)는 src/jobs/llm-vocab.ts(최종 리뷰 m7 —
 *  클라·순수 모듈이 drizzle 없이 읽는다). 기존 소비자를 위해 같은 배열을 재수출한다(값 한 벌 — 참조 동일). */
export { LLM_PROVIDERS };
export type LlmProvider = (typeof LLM_PROVIDERS)[number];
/** codex 모델 화이트리스트(설계 §3) — 리터럴 원천은 src/jobs/llm-vocab.ts(실행 구조 리뉴얼 T2 수정 1: 클라 컴포넌트가
 *  drizzle 없이 읽도록 순수 모듈로 이동). 기존 소비자를 위해 같은 배열을 재수출한다(값 한 벌 — 참조 동일). */
export { CODEX_MODELS };
export type CodexModel = (typeof CODEX_MODELS)[number];
/** 기본은 현 세대 최상위(사용자 결정 — 09-17 "Opus 5급", 11-26 "6.2로 올려주고"). 가벼운 호출 종류는 종류 칸 → 집 잡 칸 → 추천표(src/jobs/policy.ts)가 더 작은 모델로 내린다. */
export const CODEX_DEFAULT_MODEL: CodexModel = "gpt-6.2-astra";

/** 노트 러너 데몬(§7) — pg_try_advisory_lock 키 · LISTEN/NOTIFY 채널 이름 · NOTIFY 유실 대비 안전망
 *  폴링 주기. 러너(T9)·NOTIFY 발신(T8 정책 resume·ingest 큐)이 전부 이 세 값을 import한다. */
export const NOTE_RUNNER_LOCK_KEY = 7101;
export const NOTE_RUNNER_CHANNEL = "note_runner";
export const NOTE_RUNNER_SAFETY_POLL_MS = 30_000;
/** 논문 하나가 실패한 뒤 그 논문을 다시 시도하기까지의 억제 시간(프로세스 내 기억 — DB 컬럼 아님).
 *  실패한 논문은 노트가 안 생겨 **다음 선별에도 또 뽑히므로**, 억제가 없으면 결정적으로 실패하는
 *  1편이 백오프 없는 연속 LLM 호출을 만든다(종전엔 OS 스케줄러가 60분마다 새 프로세스를 띄워 그
 *  간격을 대신 줬다 — 실행 구조 리뉴얼의 잡 러너 "틱"과는 다른, 이미 사라진 기동 방식이다).
 *  run_now·resume은 "사람이 지금 다시 해 보라 했다"라 억제를 비운다. */
export const NOTE_RUNNER_FAIL_COOLDOWN_MS = 60 * 60_000;
/** 그 억제의 **상한**. 억제는 실패 횟수에 따라 2배씩 늘어난다(base·2·4·… — failure-cooldown.ts):
 *  평탄한 60분이면 결정적으로 고장난 논문 1편이 하루 24번 LLM을 부르고, 그 24번이 전부 같은 실패다.
 *  상한을 24시간에 두는 이유는 "하루 한 번은 다시 해 본다"가 사람의 기대치이기 때문이다(그 사이
 *  환경이 고쳐졌을 수 있다). /status [지금 실행]·[재개]는 횟수까지 0으로 되돌린다. */
export const NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS = 24 * 60 * 60_000;

// ── 실행 구조 리뉴얼(2026-09-23 · 스펙 §4) — 공급자 정책 1행 + 잡별 정책 ─────────────────
// 구 노트 러너 정책 표(F-2 한 행 — 0052에서 DROP)를 대체한다. 두 표로 가르는 이유: "어느 공급자·모델로 부르나 · 언제 조용히 하나 ·
// 하루 몇 번까지"는 LLM 잡 전부가 공유하는 한 벌이고(J3 전역), "켜짐 · 시간당 상한 · 주기 · 덮어쓰기"는
// 잡마다 다르다. 구 표는 잡별 예산을 컬럼으로 늘어놓아(limit·enrich·verify) 잡이 늘 때마다 컬럼이 늘었고,
// 검증 3종이 예산 하나를 앞에서부터 소진하는 기아를 만들었다(스펙 §1 — 저자 검증 0/113).

/** 공급자 정책(한 행 'default'). 읽기·쓰기·검증은 src/jobs/policy.ts(T2) 한 곳 — 행이 없으면 로더가 기본 행을 만든다. */
export const llmPolicy = pgTable("llm_policy", {
  id: text("id").primaryKey().default("default"),
  // 공급자 셋은 같은 줄이다(0084 — 사용자 2026-12-09 "시스템적으로는 동일 선상에"): 주 · 폴백 모두 claude|codex|agy 어느 것이든 고른다.
  provider: text("provider", { enum: LLM_PROVIDERS }).notNull().default("claude"), // 주 공급자
  // 폴백 공급자 — 주 호출이 죽거나 한도면 한 번 더 부를 공급자. **null = 폴백 끔**(어느 종류에도 폴백이 없다). 주와 같은 값은 저장 검증이 거부한다.
  // 종류마다의 폴백 공급자는 종류 칸 → 집 잡 칸 → 추천표 → 이 칸 → 주 칸 가운데 처음으로 그 종류의 주와 다른 것(policy.ts fallbackProviderOf).
  // 0084 전에는 켬/끔(fallback)이었고 켜면 늘 주의 반대편(claude ↔ codex)이었다 — 0084가 그 값을 그대로 옮겼다.
  fallbackProvider: text("fallback_provider", { enum: LLM_PROVIDERS }).default("codex"),
  // 공급자별 모델·effort 칸을 **따로** 둔다 — 구 표는 effort 한 칸을 두 공급자가 공유해 claude 어휘가 codex
  // 호출로 그대로 샜다(스펙 §1). null = 그 CLI 기본. 허용 어휘는 src/jobs/llm-vocab.ts 한 벌(llm-provider.ts는 재수출)
  // — DB는 text만 안다.
  claudeModel: text("claude_model"),   // null | sonnet | opus
  claudeEffort: text("claude_effort"), // null | low | medium | high | xhigh | max
  codexModel: text("codex_model"),     // null = CODEX_DEFAULT_MODEL
  codexEffort: text("codex_effort"),   // null | codex 허용 어휘(T2가 llm-provider.ts에 확정)
  agyModel: text("agy_model"),         // null = AGY_DEFAULT_MODEL(0084 — claude · codex 칸과 같은 칸)
  agyEffort: text("agy_effort"),       // null = AGY_DEFAULT_EFFORT · agy 허용 어휘(low|medium|high|xhigh)
  // 조용한 시간 창(로컬 시, start 포함·end 제외). **start == end = 하루 종일**(새 기본 0·0 — 구 표 기본
  // 0·8은 "밤에만"이었다). start > end면 자정을 넘긴다. usesWindow 잡(배치·주기)만 지킨다.
  windowStartHour: integer("window_start_hour").notNull().default(0),
  windowEndHour: integer("window_end_hour").notNull().default(0),
  dailyCap: integer("daily_cap"), // usesProvider 잡 호출 합의 일일 상한(자정 리셋). null = 상한 없음
  // 공급자별 한도 정지(blocked ≠ failed). **null = 정지 아님**, 값 = 그 시각까지 정지 — 지나면 판정이 스스로
  // 통과한다(자동 재개). 칸이 공급자마다인 이유: claude가 막혀도 codex 잡·수확은 계속 돈다(스펙 §3).
  // 공급자 → 칸은 src/jobs/policy.ts PAUSE_COLUMN 한 자리다(읽기 providerPauses · 쓰기 pauseProvider · resumeProvider).
  pausedClaudeUntil: timestamp("paused_claude_until"),
  pausedCodexUntil: timestamp("paused_codex_until"),
  // agy(Gemini 한도 — 호출 종류 설계 §13.4): 한도면 Gemini 묶음의 다시 차는 시각까지. 그동안 agy 종류는 폴백(codex)이 받는다.
  pausedAgyUntil: timestamp("paused_agy_until"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  // 주와 폴백 공급자는 늘 다르다(0086 — 저장 검증 validateLlmPolicyPatch · llmFallbackProviderError가 먼저 막고, 손으로 고친 SQL도 여기서 막힌다).
  // 같은 행이 생기면 해석은 반쯤 "폴백 없음"이 되고 전역 카드는 그 값을 고르기에 보이지 못한다(2026-12-09 독립 검토).
  check("llm_policy_fallback_differs", sql`${t.fallbackProvider} is null or ${t.fallbackProvider} <> ${t.provider}`),
]);

/** 잡별 정책(pk = 잡 id). 행이 없으면 레지스트리 기본값(src/jobs/registry-meta.ts)으로 읽고 저장 시 upsert한다
 *  — 회차 예산 3종(구 표)은 "회당 편수"라 "시간당"으로 옮기면 뜻이 바뀌어 0051이 백필하지 않는다(스펙 §4).
 *  유일한 예외는 enabled: 구 행이 꺼져 있었으면(enabled=false) 0051이 JOB_IDS 14개(0051 시점 — judge 은퇴 뒤 13) 전부에 enabled=false
 *  행을 심는다(R3 — 검사관 A8/B9, 꺼 둔 러너가 이 병합으로 조용히 켜지지 않게). */
export const jobPolicy = pgTable("job_policy", {
  jobId: text("job_id", { enum: JOB_IDS }).primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  perHour: integer("per_hour"),           // 즉시·배치 잡의 시간당 상한. null = 메타 기본
  intervalDays: integer("interval_days"), // 주기 잡 간격(일). null = 메타 기본
  // 덮어쓰기(J3 "다르게"). 이 잡이 집인 종류(호출 종류 설계 §3)의 종류 칸(llm_kind_policy)이 비면 이 칸을 읽고, 이 칸도 비면(null = 덮어쓰지 않음)
  // 추천표(src/jobs/model-recommendations.json) → 전역(llm_policy) 순으로 상속한다(설계 §5). 0082가 추천표와 같은 덮어쓰기를 비웠다 — 이 칸은
  // 추천과 다르게 두려는 사람의 값을 담는 자리다. model·effort는 **이 행의 provider가 있을 때만** 뜻이 있고(provider 없이 model만 둔 행은 읽지 않는다 — J3 묶음)
  // 그 provider의 어휘로 읽는다: 어휘 밖 값과 빈 칸은 그 공급자의 전역 칸의 같은 칸을 따르고, provider만 둔 행은 칸을 두지 않은 것이라 그 공급자의 추천표 칸을 읽는다.
  // 해석은 src/jobs/policy.ts 한 곳.
  provider: text("provider", { enum: LLM_PROVIDERS }),
  model: text("model"),
  effort: text("effort"),
  // 폴백 덮어쓰기(0082 — 설계 §5 "폴백은 공급자를 적는 묶음"): 주 호출이 죽거나 한도면 한 번 더 부를 (공급자·모델·effort). 위 세 칸과 같은 J3 묶음
  // 규칙이다 — model·effort는 fallback_provider가 있어야 하고(없으면 저장을 거부) 그 공급자의 어휘(llm-vocab.ts PROVIDER_VOCAB) 안의 값만 둔다.
  // 주 공급자와 같은 공급자도 거부한다. null = 덮어쓰지 않음 — 폴백 공급자는 추천표 폴백 → 전역 폴백 → 전역 주 가운데 주와 다른 첫 공급자(policy.ts fallbackProviderOf)이고
  // 모델·effort는 그 공급자의 추천표 칸 → 전역 칸 순이다. 전역 폴백(llm_policy.fallback_provider)이 꺼져 있으면(null) 쓰이지 않는다. 저장 검증·해석은 src/jobs/policy.ts 한 곳(DB는 text만 안다).
  fallbackProvider: text("fallback_provider", { enum: LLM_PROVIDERS }),
  fallbackModel: text("fallback_model"),
  fallbackEffort: text("fallback_effort"),
  // 수동 실행 대기 표지 — [지금 실행]이 찍고 데몬이 소비하며 지운다. NOTIFY `run:<id>`가 유실돼도 30초
  // 안전망이 이 칸을 보고 집어 간다(구 run_now_requested의 잡별 판).
  manualRequestedAt: timestamp("manual_requested_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** 종류별 정책(0082 — 호출 종류 설계 §5 · pk = 종류 id). 잡 아래 한 단계: 잡은 언제·얼마나, 종류는 무엇을 묻나. **행이 없는 것이 정상**이다 —
 *  job_policy와 같은 규율: 읽기는 행을 만들지 않고 사람이 이 종류만 다르게 두는 순간 upsert로 생긴다. 종류 칸을 job_policy에 두지 않은 까닭: 연결 제안처럼
 *  두 잡이 부르는 종류의 설정이 한 곳이어야 한다. 해석 순서(설계 §5 — src/jobs/policy.ts 한 곳): 이 표 → 그 종류의 집 잡(job_policy) →
 *  추천표(src/jobs/model-recommendations.json) → 전역(llm_policy). 주 호출과 폴백이 같은 순서를 따른다. */
export const llmKindPolicy = pgTable("llm_kind_policy", {
  // 호출 종류 id(CALL_KIND_IDS — src/jobs/call-kind-ids.ts). text enum이라 값 집합은 TS 타입만 좁힌다(DDL 없음).
  kindId: text("kind_id", { enum: CALL_KIND_IDS }).primaryKey(),
  // 주 호출 덮어쓰기(J3 "다르게" — job_policy와 같은 공급자 묶음). null = 덮어쓰지 않음(이 종류의 집 잡 칸 → 추천표 → 전역). model·effort는 provider가 있어야
  // 하고(없으면 저장을 거부 — provider 없이 model만 두면 전역 공급자가 바뀌는 순간 "codex에 sonnet"이 조용히 생긴다) 그 공급자의 어휘(llm-vocab.ts
  // PROVIDER_VOCAB) 안의 값만 둔다. 저장 검증은 src/jobs/policy.ts 한 곳(DB는 text만 안다).
  provider: text("provider", { enum: LLM_PROVIDERS }),
  model: text("model"),
  effort: text("effort"),
  // 폴백 덮어쓰기: 주 호출이 죽거나 한도면 한 번 더 부를 (공급자·모델·effort). 위 세 칸과 같은 묶음 규칙이고 주 공급자와 같은 공급자는 저장을 거부한다.
  // null = 덮어쓰지 않음(이 종류의 집 잡 폴백 칸 → 추천표 폴백 → 전역 폴백 → 전역 주 · 모델·effort는 추천표 → 전역). 전역 폴백(llm_policy.fallback_provider)이 꺼져 있으면(null) 쓰이지 않는다.
  fallbackProvider: text("fallback_provider", { enum: LLM_PROVIDERS }),
  fallbackModel: text("fallback_model"),
  fallbackEffort: text("fallback_effort"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // 사람이 마지막으로 저장한 시각(저장 함수만 갱신한다)
});
export type KindPolicyRow = typeof llmKindPolicy.$inferSelect;

/** 데몬 맥박(한 행 'default' — 브리프 B1). 화면이 "틱"(데몬이 살아서 판정하고 있다)과 "마지막 작업"(job_runs —
 *  실제로 잡을 돌렸다)을 따로 말하게 한다: 할 일이 없는 데몬은 job_runs가 몇 시간째 그대로라 활동만 보면 죽은 것처럼
 *  읽혔다. started_at = 데몬 기동 시각, tick_at = 마지막 안전망 틱(30초 — pump가 긴 호출로 바빠도 찍힌다).
 *  읽기·쓰기는 src/jobs/heartbeat.ts 한 곳. 행이 없으면(마이그레이션 직후·데몬 미기동) 화면은 "틱 기록 없음".
 *  stopped_at·stop_reason(0073 — 2026-10-25 후속 5): 데몬이 **스스로 알고 멈춘** 시각·사유(정상 종료·SIGTERM·잡히지 않은 예외·잠금 상실 —
 *  scripts/note-run.ts가 best-effort로 적는다). 기동이 둘 다 비운다. 정지인데 비어 있으면 JS가 손쓸 틈 없이 죽은 것(급정지 — 10-25
 *  0xC0000409처럼 네이티브 크래시)이라 화면은 "기록 없음(급정지)"라 말한다. */
export const daemonHeartbeat = pgTable("daemon_heartbeat", {
  id: text("id").primaryKey().default("default"),
  startedAt: timestamp("started_at").notNull(),
  tickAt: timestamp("tick_at").notNull(),
  stoppedAt: timestamp("stopped_at"),
  stopReason: text("stop_reason"),
});

// ── §10 운영 자동화 — 잡 실행 이력 ────────────────────────────────────────────
// 잡 회차의 실행 사실 기록(§6.5 ④ 예외 아님 — 재계산 불가한 사실). 상태 탭 신선도 판정(잡별 마지막 성공)과
// 이력 표의 단일 원천. 실행 구조 리뉴얼(0051)부터 즉시·배치 잡은 단위마다가 아니라 **60분 묶음 행** 하나에
// 누적하고(unit_count), 주기 잡은 회차 1행이다(스펙 §5 — 행 폭증 방지).
// 잡 회차 종결 어휘 — 정본은 src/jobs/ids.ts `JOB_STATUSES`(ok·partial·failed·blocked·aborted). (구 별칭
// JOB_RUN_STATUSES는 src 소비 0이라 09-25 감사 B1에서 제거.)
export type { JobRunStatus } from "../jobs/ids";

export const jobRuns = pgTable("job_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 잡 이름 = JOB_IDS ∪ LEGACY_JOB_NAMES(weekly·evolution·notes·judge — 과거 행 존치, 새 행은 T7 이후 JOB_IDS만).
  // text enum이라 DDL이 없다 — 값 집합은 TS 타입만 좁힌다. 신선도 간격은 schema가 아니라 잡 메타가 답한다.
  job: text("job", { enum: JOB_RUN_NAMES }).notNull(),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"), // 미완(진행 중·크래시)이면 null
  // (구 성공 표지 ok boolean은 0057에서 DROP — 감사 B6 이월 6. 성공 판정은 status + finished_at, src/ops/job-runs.ts isOkRun.)
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}), // 수확 카운트·에러 메시지
  // 회차 종결 상태(§3.2·§8) — job_runs의 진실 한 칸. 생산 지점은 src/jobs/run-record.ts 한 벌(openRound·
  // recordUnitStart·closeRound·recordUnitEnd)이고 aborted(기동 시 좌초 종결)는 src/ops/job-runs.ts
  // abortUnfinishedRuns가 쓴다. **기본값이 없다**(0056 — audit A33): 구 기본 'ok'는 값 없이 INSERT하면
  // status='ok' ∧ ok=false 모순 행을 만들었다. 진행 중 행은 status가 아니라 finished_at null로 식별한다.
  // 0051: + partial(일부 단위 실패·한도 전 중단 — 1단계 백오프 1h = 틱 리듬(backoff.ts). 생산자는 실행 구조 리뉴얼 T7).
  status: text("status", { enum: JOB_STATUSES }).notNull(),
  // 이 행이 처리한 단위 수(논문·개념·제안·저자·기관·인용 — 잡 메타의 unit). 주기 잡은 회차가 센 수,
  // 즉시·배치 잡은 60분 묶음에 누적한 수. 과거 행은 0(세지 않았다 — 지어내지 않는다).
  unitCount: integer("unit_count").notNull().default(0),
  // **실제 답한** 공급자·모델(폴백이 답했으면 보조 쪽 — 스펙 §1 provenance 오류의 교정). enum을 걸지 않는
  // 이유: 구 judge(Ollama, 2026-09-24 은퇴) 행이 같은 칸에 'ollama'를 적었다. 수확 잡·과거 행은 null.
  provider: text("provider"),
  model: text("model"),
}, (t) => [
  // 신선도/이력 조회는 (job, startedAt desc) — 잡별 최근 성공을 빠르게.
  index("job_runs_job_started_idx").on(t.job, t.startedAt),
]);

// ── 단위 실패 기억(2026-10-05) — 실패 억제를 데몬 재시작 뒤에도 잇는다 ─────────────────
// 단위(논문·엔티티·검증 대상)별 **연속** 실패 수. 종전의 실패 억제는 프로세스 메모리뿐이라(src/jobs/runners/cooldown.ts) 데몬이
// 재시작할 때마다(로그상 44회) 0이 되어, 결정적으로 실패하는 단위가 재시작마다 다시 시도됐다(note가 가장 비싼 호출이다).
// 실패 시 upsert(+1), 성공 시 행 삭제 — 행이 있다는 것이 "지금 연속 실패 중"이다. 한도·공급자 정지로 인한 중단(blocked)은 세지 않는다.
// unit_id는 잡마다 어휘가 다르다(note·suggest = 논문 id · enrich = `kind:id` · verify.* = `name/label` · s2 = `capture:<ref>` — 2026-11-08
// 포착 다시 묻기: 웹의 대화 포착이 S2가 답하지 못한 ref를 남기고 s2 회차가 다시 묻는다) — 그래서 FK가 없다.
// 읽고 쓰는 곳은 cooldown.ts 한 벌(메모리 억제 시드 + 포기 상한 UNIT_FAILURE_GIVE_UP · 웹 쪽 입구 bumpUnitFailure·isFailingUnit — src/capture/capture.ts가 부른다).
export const jobUnitFailures = pgTable("job_unit_failures", {
  job: text("job").notNull(),
  unitId: text("unit_id").notNull(),
  failures: integer("failures").notNull(),
  lastFailedAt: timestamp("last_failed_at").notNull(),
  lastError: text("last_error"),
}, (t) => [primaryKey({ columns: [t.job, t.unitId] })]);

// ── Pass D 절 저장소(2026-08-04 · benchmark kind는 2026-08-12) ─────────────
// 개념·분야·벤치마크 페이지 내용을 **절 단위**로 저장한다. 절마다 잠금·출처·버전이 따로 필요해
// 컬럼으로는 절이 늘 때마다 스키마가 늘어난다(설계 §4).
// 읽기는 classify/entity-description.ts의 loadEntitySections() 하나만 거친다(Task 2에서 붙었다) —
// 소비처가 이 테이블을 직접 select 하지 않는다. `entityKind`+`entityId`가 세 테이블 중 하나를
// 가리키는 다형 설계라 **FK 제약이 없고**(한 컬럼이 여러 테이블을 못 가리킨다), 참조 무결성이 DB가
// 아니라 그 로더의 kind 필터에 있다. 새 읽기 경로를 만들 땐 반드시 로더를 거칠 것.

// 절 어휘의 **단일 원천**. 아래 두 테이블의 enum과 classify/entity-description.ts의 `SectionKey`
// 타입이 전부 이 배열에서 파생한다 — 절 목록을 순회해야 하는 곳(Pass D 게이트의 "전 절 잠김" 판정)이
// 생기면서 값이 필요해졌고, 값과 타입이 갈라지지 않으려면 원천이 하나여야 한다. 여기 두는 이유는
// import 방향이다: entity-description은 이 파일을 이미 import하지만 반대는 순환이 된다.
// 절을 늘리면 이 배열만 고친다(단, 절 추가는 마이그레이션이 아니라 text-enum이라 DDL 변경은 없다).
// **순서가 곧 개념 페이지의 절 순서다**(개념 층 §4 — 정의 → 역사 → 쓰임 → 관련). 어휘가 4개라고
// 모든 kind가 4절을 답하는 것은 아니다 — "그 kind에게 실제로 묻는 절"은 classify/entity-kind-tables.ts의
// PROMPT_SECTION_KEYS가 답한다(저자·기관은 소개 한 절).
export const SECTION_KEYS = ["definition", "history", "usage", "related"] as const;

export const entitySections = pgTable(
  "entity_sections",
  {
    // text enum이라 값 추가는 DDL 불변(institution_aliases.source 관례) — 'benchmark'는 벤치마크 엔티티
    // (2026-08-12 설계)의 세 번째 kind, 'author'는 저자 엔티티(2026-09-06 설계 §3.3)의 네 번째 kind
    // (절은 V 저자 검증기가 쓴다 — Pass D 아님: entity-kind-tables.ts ENRICH_SCHEDULE on_demand).
    // 'institution'은 기관 엔티티(2026-09-17 설계 §3.5)의 다섯째 kind — 절은 V 기관 검증기(on_demand 동형).
    // 아래 entity_revisions와 EntityKind 타입이 같이 움직인다(동기 트립와이어: entity-kind-tables.ts).
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author", "institution"] }).notNull(),
    entityId: uuid("entity_id").notNull(),
    sectionKey: text("section_key", { enum: SECTION_KEYS }).notNull(),
    text: text("text").notNull(),
    // 이 절의 현재 텍스트를 **마지막으로 쓴 주체**(provenance) — 화면이 "내가 수정"/"LLM 생성"을
    // 표시할 때 이력(entity_revisions)을 매번 조회하지 않게 하는 비정규화다.
    // ⚠ Pass D의 게이트(이 절을 건드려도 되는지)는 이 컬럼이 **아니라 lockedAt 하나**다.
    // 저장(saveUserSection)은 actor='user'와 lockedAt을 항상 같이 세팅하지만, 잠금 해제
    // (unlockSection — classify/section-edit.ts)가 있어 둘은 실제로 갈라진다(actor='user'인데
    // lockedAt=null인 절이 존재한다) — 그때도 게이트 판정은 여전히 lockedAt만 본다
    // (08-05 리뷰 Important 1).
    actor: text("actor", { enum: ["llm", "user"] }).notNull(),
    // Pass D 금지 표시. null = 잠기지 않음(Pass D가 건드릴 수 있음). 게이트는 이 컬럼 하나다.
    lockedAt: timestamp("locked_at"),
    // 자기 산출물이 사는 테이블에 자기 버전을 기록한다(§9 Pass 구조 리뷰 ④). 단, 이 값은 이 절의
    // **현재 텍스트를 생성한** Pass D 버전이지 "마지막으로 검토한" 버전이 아니다. no_change
    // 경로는 텍스트를 다시 쓰지 않으므로 이 값을 갱신하지 않는다("검토했다"는 사실은
    // entity_revisions에만 남는다, 아래 참고). null = 아직 Pass D가 이 절의 텍스트를 생성한 적
    // 없음(actor='user'로만 존재해 온 절 등) — paperNotes.suggestVersion과 같은 관례로, NULL의
    // 뜻과 판정식을 컬럼 옆에 적는다(schema.ts paper_notes 블록 참고, 08-05 리뷰 Important 2 ②).
    passDVersion: text("pass_d_version"),
    // defaultNow()는 insert 전용 — upsert(create/update 경로)에서 손으로 new Date()를 채워야
    // 실제로 갱신된다. 이 리포의 알려진 함정(ingest-note.ts:49 동형).
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.entityKind, t.entityId, t.sectionKey] })],
);

// 이력. no_change를 남기는 것이 게이트 수렴의 핵심이다 — 이게 없으면 같은 논문으로 매 회차 다시 묻는다.
//
// 게이트 규칙(구현은 Task 4의 몫 — 여기는 계약만 못박는다):
//   후보 = (현재 링크 집합 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅)
//          또는 (마지막 LLM 검토의 passDVersion !== ENRICH_PROMPT_VERSION)
//          또는 (정의가 빈 열린 칸 ∧ 정의 칸의 마지막 LLM 검토가 no_change — 2026-12-02 빈 칸 규칙 전의 옛 검토를 한 번 다시, enrich-targets.ts)
// 앞 조건만 있으면 새 논문이 안 붙는 한 프롬프트를 개선해 ENRICH_PROMPT_VERSION을 올려도 재검토가
// 안 걸린다 — NOTE_PROMPT_VERSION·SUGGEST_PROMPT_VERSION은 올리면 재큐잉되는데 D만 안 되던 구멍이었다
// (08-05 리뷰 Important 2, 이게 이 테이블에서 제일 중요한 계약이다).
export const entityRevisions = pgTable(
  "entity_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author", "institution"] }).notNull(),
    entityId: uuid("entity_id").notNull(),
    sectionKey: text("section_key", { enum: SECTION_KEYS }).notNull(),
    action: text("action", {
      // user_edit의 생산자는 classify/section-edit.ts(saveUserSection — 사용자 절 편집)다.
      // revert만 아직 생산자가 없다(설계 §7 "되돌리기 UI는 후속"). 이 리포의 기본값은
      // 반대 방향(값은 필요해질 때 추가 — text-enum이라 마이그레이션 불필요, institution_aliases.source
      // enum 참고)인데 여기서 값 자리를 미리 두는 건 예외다: revert를 나중에 넣을 때 "no_change와
      // 뭘로 구분해 남길지"를 다시 설계하지 않도록, 이력 액션의 전체 어휘를 처음부터 확정해 둔다
      // (08-05 리뷰 Minor 4).
      // not_found(2026-12-02 — 사용자 "바꿀 것 없음이야 찾을 수 없음이야. 처음 쓰는 건데 바꿀 것 없음이 이상한데?"): 저자·기관 프로필 회차가
      // 빈 칸(처음 쓰는 칸)에 쓸 자료를 찾지 못했다고 답한 검토 — reason이 무엇을 찾아봤는지다. no_change("봤고 바꿀 게 없다")와 뜻이 달라
      // 따로 둔다. 둘 다 변경이 아니라 이력·피드에서 빠지고(entity-history REVIEW_ONLY_ACTIONS) 기준선으로는 검토다.
      enum: ["create", "update", "no_change", "not_found", "user_edit", "revert"],
    }).notNull(),
    before: text("before"),
    after: text("after"),
    reason: text("reason"),
    // 이 회차가 근거로 삼은 논문 — 변경 행(create/update)에서는 **그 변경을 촉발한** 논문이고, 화면의
    // 인라인 출처가 이 논문으로 링크한다. no_change 행에도 같은 값이 실린다: 그 회차가 무엇을 보고
    // "바꿀 것 없음"으로 판단했는지도 진짜 정보라 버리지 않는다(화면이 출처로 뽑는 것은 **마지막 실제
    // 변경**뿐이므로 — 설계 §11 — no_change 행의 이 값이 "이 논문 때문에 갱신"으로 오독될 자리는 없다).
    // 값 규칙은 인입에 있다(ingestEnrich): 새 논문이 정확히 한 편일 때만 그 논문, 여럿이면 null —
    // 여럿 중 하나를 고르면 실제로 없었던 인과를 만든다.
    sourcePaperId: uuid("source_paper_id").references(() => papers.id, { onDelete: "set null" }),
    // 이 검토가 실제로 본 논문 집합. paper_methods에 시각 컬럼이 없어 게이트를 시각으로 계산할 수
    // 없으므로, 현재 링크 집합에서 이 집합을 빼서 "새로 붙은 논문"을 구한다(설계 §4).
    reviewedPaperIds: jsonb("reviewed_paper_ids").$type<string[]>().notNull().default([]),
    // 뜻을 넓힌다(저자 사이클 §3.3): "그 절을 만든 **프롬프트 버전**" — kind method/task/benchmark는 Pass D
    // (ENRICH_PROMPT_VERSION), kind author는 V 저자 검증기(AUTHOR_PROFILE_VERSION 'ap1'), kind institution은 V 기관 검증기(T4). 컬럼 이름은 그대로 두고
    // (컬럼 개명은 DDL·이력 행 전부를 건드린다) 게이트가 kind별로 자기 버전과 비교한다. 아래 주석의 "Pass D"는 그 특수 사례다.
    // 이 검토(no_change 포함)를 만든 Pass D 버전. actor='llm' 행에는 애플리케이션이 항상 채운다 —
    // no_change까지 남기는 이유(위 헤더)와 같은 이유로, "이 버전이 이미 이 논문들을 보고 판단했다"를
    // 알아야 프롬프트 개선 시 재검토를 강제할 수 있다(위 게이트 규칙 둘째 항).
    // actor='user' 행은 **nullable로 두고 null**을 채운다(notNull이 아니다) — 사용자 편집은 Pass D
    // 프롬프트로 만든 게 아니라서, 빈 문자열이나 현재 버전을 채우면 실제로 없었던 사실을 있었던
    // 것처럼 기록하게 된다(paperNotes.suggestVersion과 같은 판단 — 모르거나 해당 없는 값은 만들어
    // 채우지 않는다). 게이트 판정은 반드시 "마지막 **LLM** 검토"만 보므로(위 헤더), user 행의
    // null이 판정에 섞일 일도 없다(08-05 리뷰 Important 2 ①).
    passDVersion: text("pass_d_version"),
    actor: text("actor", { enum: ["llm", "user"] }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 이 인덱스가 실제로 받는 것은 **화면의 절별 이력 조회**다(entityKind+entityId로 좁히고
    // createdAt 최신순). no_change도 남기는 설계라 이 테이블은 단조 증가하므로, 인덱스가 없으면
    // 엔티티 하나의 이력 조회가 전체 스캔이 된다(job_runs의 (job, startedAt)와 동형 패턴).
    //
    // ⚠ 게이트(classify/enrich-targets.ts의 llmBaselines)는 이 인덱스를 **못 받는다**. 게이트는
    // entityId로 좁히지 않고 kind 한 쪽 전량을 createdAt 내림차순으로 훑어 엔티티별 첫 행만 취하므로
    // 쓸 수 있는 선행열이 entityKind 하나뿐이다(08-05 품질 리뷰 M-5 — 여기 "게이트도 같은 접두열을
    // 쓴다"고 적혀 있던 것은 사실이 아니었다). 지금 규모(개념 255 + 분야 86, 회차당 엔티티마다 최대
    // 2행)에서는 그 전량 스캔이 더 싸고 단순해 그대로 둔다. 바꿔야 하는 조건은 enrich-targets.ts의
    // llmBaselines 도크에 적어 뒀다.
    index("entity_revisions_entity_created_idx").on(t.entityKind, t.entityId, t.createdAt),
  ],
);

// ── 스포트라이트(2026-10-02 홈 재설계 스펙 §2 · 0059) — 홈이 회전시키는 카드 후보 · 종류별 조절 · 방문 계수기 ──
// 세 표의 읽기·쓰기 입구는 src/spotlight/store.ts 한 곳이다(anchors/store.ts 관례 — 다른 파일이 직접 select/update하지 않는다).
// 어휘(kind·family·subject_kind·status)는 src/spotlight/kinds.ts 정본의 text enum이라 종류를 더해도 DDL이 없다.

// 한 행 = 보여 줄 수 있는 일 하나. 카드에는 문장이 아니라 **재료**(payload — 숫자·이름)를 저장한다. 문구는 text.ts가 화면에서
// 조립하므로 문구를 고쳐도 잡을 다시 돌리지 않는다. key = `종류:대상:판별자`(같은 일은 같은 키 — 잡이 다시 돌아도 중복 없음).
// 노출 칸(seen_count·last_seen_at·clicked_at)은 화면의 기록 API만 쓴다. 잡의 upsert는 이 셋과 dismissed를 건드리지 않는다
// (회차마다 덮어쓰면 본 횟수 할인이 매 회차 0으로 돌아간다). factors·base_score는 잡이 계산한 기본 점수 요인이다
// (/spotlight가 내역을 보인다). 신선도·본 횟수·조절·안 가본 곳은 요청 시 계산이라 저장하지 않는다(곧 낡는다).
// subject_id에 FK를 걸지 않는 이유: 대상이 논문·개념·태스크·저자·기관 다섯 표에 걸친 다형이고(entity_sections 관례),
// external(서재 밖 논문)은 id가 없다. 대상이 사라지면 다음 회차의 수집기가 카드를 내지 않아 expired로 닫힌다.
export const spotlightCards = pgTable("spotlight_cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull(),
  kind: text("kind", { enum: KIND_IDS }).notNull(),
  family: text("family", { enum: FAMILIES }).notNull(),
  subjectKind: text("subject_kind", { enum: SUBJECT_KINDS }).notNull(),
  subjectId: uuid("subject_id"), // external은 null
  payload: jsonb("payload").$type<CardPayload>().notNull(),
  href: text("href").notNull(),
  anchorKey: text("anchor_key"), // 앵커 id 또는 'residual' — 색 막대·메타 줄. null = 앵커와 무관한 대상
  occurredAt: timestamp("occurred_at").notNull(), // 일이 일어난 시각(발견 갈래는 계산 시각)
  factors: jsonb("factors").$type<CardFactors>().notNull(),
  baseScore: real("base_score").notNull(),
  status: text("status", { enum: CARD_STATUSES }).notNull().default("active"),
  seenCount: integer("seen_count").notNull().default(0),
  lastSeenAt: timestamp("last_seen_at"),
  clickedAt: timestamp("clicked_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // defaultNow()는 INSERT 전용 — upsert의 갱신 경로는 store.upsertCards가 회차 시각을 손으로 넣는다(entity_sections 함정과 같다).
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  // 잡의 upsert(ON CONFLICT key)가 기대는 유일성 — "같은 일 한 행"을 DB가 지킨다.
  uniqueIndex("spotlight_cards_key_uq").on(t.key),
  // 홈 요청(status='active' 전량)과 만료(status='active' ∧ kind ∈ 회차가 돈 종류)가 같은 접두열을 쓴다.
  index("spotlight_cards_status_kind_idx").on(t.status, t.kind),
]);

// 종류별 "덜 보기·더 보기" 배수(pk = 종류). 행이 없으면 1.0이다(SP5 — 기록이 0이어도 중립). 0.25~2.0 범위는 DB 제약이 아니라
// store.bumpPref → score.nextPref가 지킨다(anchors 상한 6과 같은 관례 — 숫자는 score.ts 한 벌).
export const spotlightPrefs = pgTable("spotlight_prefs", {
  kind: text("kind", { enum: KIND_IDS }).primaryKey(),
  multiplier: real("multiplier").notNull().default(1),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// 상세 페이지 방문 계수기(pk = 대상). 로그가 아니라 대상별 한 행이다(1인 사용 — 행 수가 대상 수를 넘지 않는다).
// 쓰는 곳은 /api/visits(VisitBeacon) 하나, 읽는 곳은 스포트라이트 점수(거리·안 가본 곳)와 unopened_hub 수집기다.
// 대상 = 논문·개념·태스크·저자·기관·벤치마크 상세(benchmark는 방문 기록 전용 대상 종류 — 판정 R1).
// FK 없음(다형 — 위 spotlight_cards와 같은 이유).
export const entityVisits = pgTable("entity_visits", {
  entityKind: text("entity_kind", { enum: SUBJECT_KINDS }).notNull(),
  entityId: uuid("entity_id").notNull(),
  count: integer("count").notNull().default(0),
  firstVisitedAt: timestamp("first_visited_at").notNull(),
  lastVisitedAt: timestamp("last_visited_at").notNull(),
}, (t) => [primaryKey({ columns: [t.entityKind, t.entityId] })]);

// 논문 페이지 탭 열람 계수기(0080 — 2026-11-26 인용 맥락 쓰임 점검: 피인용 탭을 실제로 여는지 재려고). entity_visits와 같은 꼴 — 로그가 아니라
// 논문×탭 한 행(1인 사용). 쓰는 곳은 /api/visits(논문 탭 바의 VisitBeacon tab — 그 탭이 2초 이상 보이면 1회) 하나, 지우는 곳은 기록 초기화
// (store.resetRecords) 하나다. 아직 읽어 쓰는 화면은 없다(쓰임을 잴 때 SQL로 본다). 탭 어휘 정본은 src/papers/tabs.ts.
// FK 없음 — entity_visits와 같은 이유(계수기일 뿐이라 없는 논문 id의 행도 무해하다 · /api/visits는 대상 존재를 묻지 않는다).
export const paperTabVisits = pgTable("paper_tab_visits", {
  paperId: uuid("paper_id").notNull(),
  tab: text("tab", { enum: PAPER_TABS }).notNull(),
  count: integer("count").notNull().default(0),
  firstVisitedAt: timestamp("first_visited_at").notNull(),
  lastVisitedAt: timestamp("last_visited_at").notNull(),
}, (t) => [primaryKey({ columns: [t.paperId, t.tab] })]);

// 저자 프로필 변화(author_profile)의 비교 기준(0060) — 스포트라이트 소유. authors.profile_snapshot_at_refresh(LLM 갱신 프롬프트의
// 기준 — 사람이 갱신을 눌러야 생긴다)와 별개다: 그 열에 기대면 "이미 들여다본 저자"에게만 카드가 생긴다(실측 113명 중 0명).
// 한 저자 한 행. 기준은 "마지막으로 소식을 다 전한(또는 처음 본) 스냅숏"이다. 상향 변화를 **연속으로** 전한 지(noted_at)
// 되돌아볼 창(author_profile 반감기의 만료 문턱)을 넘기고 지금 스냅숏까지 이미 전했으면(reported_at) 그때 지금으로 옮긴다 —
// 카드 상태(닫혔나)에 기대면 매주 수확되는 저자의 카드는 늘 active라 기준이 영영 안 움직인다.
// s2_author_id를 같이 두는 이유: 정체성 교정이 profile_snapshot을 비우고 **다른 사람**의 스냅숏을 다시 받는다 — 옛 기준과
// 비교하면 남의 변화가 카드가 된다. 다르면 기준을 버리고 새로 삼는다(카드 없음).
// 읽기·쓰기는 author_profile 수집기(collectors/world.ts) 한 곳이다 — 위 세 표의 store.ts 입구 규율 밖(수집기의 자기 기준선).
export const spotlightAuthorBaselines = pgTable("spotlight_author_baselines", {
  authorId: uuid("author_id").primaryKey().references(() => authors.id, { onDelete: "cascade" }),
  s2AuthorId: text("s2_author_id"),
  snapshot: jsonb("snapshot").$type<AuthorProfileSnapshot>().notNull(),
  takenAt: timestamp("taken_at").notNull(), // = snapshot.fetchedAt(파싱값) — 카드 키의 판별자
  // 이 기준선의 상향 변화를 연속으로 전하기 시작한 회차 시각. 전하지 않은 회차(변화 없음·창 밖)가 끼면 null로 돌아간다.
  notedAt: timestamp("noted_at"),
  // 마지막으로 초안에 실은 스냅숏의 fetchedAt — "지금 스냅숏을 이미 전했나"의 근거.
  reportedAt: timestamp("reported_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // 수집기는 삽입·갱신 모두 회차 now를 넣는다
});

// 대화 포착 원장(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4-5) — Claude(앱·Code·웹)가 대화에서 다룬 논문을 MCP 도구
// capture_paper로 알릴 때마다 **한 행**(추가 전용 — 같은 논문 재포착도 행을 더한다: 관심의 반복이 신호다, §7 추천의 재료).
// paper_id null = unresolved(arXiv ID를 못 얻음 — 인박스 수집 복구 카드). 논문이 지워지면 set null(원장은 남는다 — 대화의 기록).
// undone_at = 되돌림(서재 소식 카드 [되돌리기] — 같은 논문의 행 전부 + papers.map_status shelved) 또는 unresolved 카드의 [무시].
// 되돌린 논문은 다시 와도 exists로만 답하고 살리지 않는다(src/capture/capture.ts). 쓰기는 src/capture/* 한 곳(ARCHITECTURE §2 소유권 표).
export const paperCaptures = pgTable("paper_captures", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "set null" }),
  refRaw: text("ref_raw").notNull(), // 호출 측이 준 ref 원문(arXiv ID/URL·DOI·제목) — 인박스 카드 제목
  resolvedBy: text("resolved_by", { enum: CAPTURE_RESOLVED_BY }).notNull(),
  why: text("why").notNull(), // 호출 측(Claude)이 쓴 이유 1~2문장 — papers.why_note에도 채우거나 이어 쓴다
  surface: text("surface", { enum: CAPTURE_SURFACES }), // app|code|web — 호출 측이 안 주면 null
  topic: text("topic"),
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
  undoneAt: timestamp("undone_at"),
  // S2가 이 ref에 답한 것(2026-11-24 — 0078, 추가만). s2_checked_at = S2가 답한 시각(알아봤든 모르든 — 백필이 이미 물은 ref를 건너뛰는 표지 ·
  // S2가 답하지 못한 던짐은 찍지 않는다: 그건 다시 묻기 기억이 맡는다). s2_record = S2가 알아봤는데 arXiv 판이 없던 논문의 서지(서재 밖 논문 —
  // 인박스 카드가 아니라 기록, UNRESOLVED_CAPTURE가 뺀다). 같은 ref(trim)의 미해결 행은 같은 답을 갖는다(src/capture/capture.ts noteS2Answer).
  s2CheckedAt: timestamp("s2_checked_at"),
  s2Record: jsonb("s2_record").$type<CaptureS2Record>(),
}, (t) => [
  index("paper_captures_paper_idx").on(t.paperId),
  index("paper_captures_captured_idx").on(t.capturedAt),
]);

// ── 추천(2026-10-21 "추천 — 관심 모델 기반" 스펙 §1~§5b · 0069 — 추가 전용) ─────────────────────────────────────────────
// 쓰기는 src/recommend/* 한 곳(관심 모델 캐시는 스포트라이트 회차 말단과 recommend 잡, 후보 풀·묶음은 recommend 잡, 행동은 홈·/recommend의
// [+ 수집](/api/papers/collect)·[관심 없음](/api/recommend/[id]/dismiss)) — ARCHITECTURE §2 소유권 표.

// 관심 모델 캐시(스펙 §5 — 1행, pk 'default'). 매일 스포트라이트 회차 끝에 다시 계산한다(src/recommend/profile.ts). 없으면 recommend 잡이 계산한다.
export const interestProfile = pgTable("interest_profile", {
  id: text("id").primaryKey().default("default"),
  profile: jsonb("profile").$type<InterestProfile>().notNull(),
  computedAt: timestamp("computed_at").notNull(),
});

// 후보 풀(스펙 §2) — 서재 밖 논문 한 편 한 행(pk = S2 paperId). 세 원천(빈틈·피인용·S2 추천)의 합집합을 주 1회 잡이 보충한다.
// 제외 행(excluded_reason)도 지우지 않고 남긴다 — 왜 안 나오는지가 진단 재료다. citation_count·counted_at은 이번 관측(S2를 이번에 읽은 값),
// prev_*는 그 앞 관측(인용 속도 = 두 관측의 주당 증가 — src/recommend/rank.ts). detail_fetched_at = S2 /paper 상세(초록)를 받은 시각
// (null = 아직 — 구조 점수 상위부터 회차당 80편). title_only = 초록 없이 제목만으로 임베딩했다(관심 점수 0.8배 — 스펙 §2).
export const recommendationCandidates = pgTable("recommendation_candidates", {
  s2Id: text("s2_id").primaryKey(),
  arxivId: text("arxiv_id"),
  title: text("title"),
  abstract: text("abstract"),
  year: integer("year"),
  firstAuthor: text("first_author"), // S2 authors[0].name — 다양성 규칙(같은 1저자 최대 1편)
  citationCount: integer("citation_count"),
  countedAt: timestamp("counted_at"),
  prevCitationCount: integer("prev_citation_count"),
  prevCountedAt: timestamp("prev_counted_at"),
  sources: jsonb("sources").$type<CandidateSources>().notNull(),
  structural: real("structural").notNull().default(0),
  detailFetchedAt: timestamp("detail_fetched_at"),
  titleOnly: boolean("title_only").notNull().default(false),
  embedding: jsonb("embedding").$type<number[]>(),
  embeddingModel: text("embedding_model"),
  firstSeenAt: timestamp("first_seen_at").notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
  excludedReason: text("excluded_reason", { enum: RECOMMEND_EXCLUDED }),
  // LLM 가점(2묶음 A · 0070 — 추가 전용) — 과제 중심마다 주 1회 LLM이 "서재의 방법과 다른 접근인가"를 답한 것(src/recommend/llm-hint.ts).
  // 순위의 같은 과제·다른 방법 자리가 otherApproach면 ×1.5하고 이유 문장에 approach를 붙인다. null = 아직 안 물었다.
  llmHint: jsonb("llm_hint").$type<LlmHint>(),
  // 공개 PDF(0071 — 추가 전용) — S2 openAccessPdf.url. arXiv가 없어도 이것이 있으면 [+ 수집]이 선다(collectPaper의 두 번째 경로).
  // 상세·검색·S2 추천·인용 수 묶음 응답이 줄 때 채운다(새 값이 있을 때만 — 지우지 않는다).
  openAccessPdfUrl: text("open_access_pdf_url"),
});

// 묶음(스펙 §3) — 한 번 뽑은 5편의 머리. profile = 그때의 중심·가중 스냅숏(벡터 없음 — 재현·진단용), pool_size = 순위에 든 후보 수.
export const recommendationBatches = pgTable("recommendation_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  trigger: text("trigger", { enum: RECOMMEND_TRIGGERS }).notNull(),
  profile: jsonb("profile").$type<ProfileSnapshot>().notNull(),
  poolSize: integer("pool_size").notNull(),
  note: text("note"),
});

// 원장(스펙 §3·§6) — 묶음의 한 편 한 행. position = 묶음 안 순서(자리 → 점수). action null = 미처리(홈 블록이 보이는 행) ·
// collected = [+ 수집](paper_id = 만들어졌거나 이미 있던 논문) · dismissed = [관심 없음](그 후보는 다음 풀에서 dismissed로 빠진다).
export const recommendations = pgTable("recommendations", {
  id: uuid("id").primaryKey().defaultRandom(),
  batchId: uuid("batch_id").notNull().references(() => recommendationBatches.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  s2Id: text("s2_id").notNull(),
  arxivId: text("arxiv_id"),
  // 공개 PDF(0071) — 뽑을 때 후보 행에서 복사한다(홈·/recommend가 원장만 읽는다). arXiv도 이것도 없으면 버튼 자리에 "PDF 없음".
  openAccessPdfUrl: text("open_access_pdf_url"),
  title: text("title").notNull(),
  year: integer("year"),
  citationCount: integer("citation_count"),
  slot: text("slot", { enum: RECOMMEND_SLOTS }).notNull(),
  score: real("score").notNull(),
  components: jsonb("components").$type<PickComponents>().notNull(),
  reason: text("reason").notNull(),
  shownAt: timestamp("shown_at"),
  action: text("action", { enum: RECOMMEND_ACTIONS }),
  actedAt: timestamp("acted_at"),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "set null" }),
}, (t) => [
  index("recommendations_batch_idx").on(t.batchId),
]);
