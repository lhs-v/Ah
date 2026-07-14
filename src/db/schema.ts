import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean } from "drizzle-orm/pg-core";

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
  // 수용 곡선 {연도: 인용 유입수} — 대형 논문은 상위 1만 표본(§2.4)
  citationYears: jsonb("citation_years").$type<Record<string, number>>(),
  s2FetchedAt: timestamp("s2_fetched_at"),
});

export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  // §2.2 정체성 = s2AuthorId(unique, null 허용 — S2 미매칭 저자는 name 기반 잔존).
  // name unique는 해제: 동명이인은 s2AuthorId로 갈라진다. 표기 변형은 aliases에 흡수.
  name: text("name").notNull(),
  s2AuthorId: text("s2_author_id").unique(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  hIndex: integer("h_index"),
  paperCount: integer("paper_count"),
  citationCount: integer("citation_count"),
  authorFetchedAt: timestamp("author_fetched_at"),
});

export const paperAuthors = pgTable(
  "paper_authors",
  {
    paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => authors.id),
    position: integer("position").notNull(),
    affiliation: text("affiliation"),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.authorId] })],
);

export const ingestJobs = pgTable("ingest_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  step: text("step", { enum: ["fetch_pdf", "extract", "metadata", "embed", "reception", "references", "graph", "wiki"] }).notNull(),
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
  intent: text("intent"),
  // S2 신호 보강(스펙 §2.4): intents 배열 전체 보존(구 intent 단수는 호환 유지 — intents[0]와 동치),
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
  action: text("action", {
    enum: ["wiki_update", "graph_update", "embed", "milestone_propose", "milestone_decide"],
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
    type: text("type", { enum: ["citation", "semantic", "wiki"] }).notNull(),
    weight: integer("weight").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.srcId, t.dstId, t.type] }),
    check("edges_ordered", sql`${t.srcId} <= ${t.dstId}`),
  ],
);

// 이정표 전환 제안 (플랜 B가 생성·소비 — 스펙 §4.1). paperId nullable: add 제안은 승인 전 논문이 없다.
export const milestoneProposals = pgTable("milestone_proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "cascade" }),
  action: text("action", { enum: ["promote", "demote", "add"] }).notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  llmReason: text("llm_reason").notNull(),
  // 판정 시점 스냅숏 { degree, reception, nodeCount, corpusAxis? } / add는 { arxivId, title, year }
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  decidedAt: timestamp("decided_at"),
});

// 이정표 평가 런 (자동: ready +5 / 수동 버튼 — 스펙 §4.3)
export const evaluationRuns = pgTable("evaluation_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  trigger: text("trigger", { enum: ["auto", "manual"] }).notNull(),
  status: text("status", { enum: ["pending", "running", "done", "failed"] }).notNull().default("pending"),
  stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
});
