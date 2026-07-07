import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check } from "drizzle-orm/pg-core";

export const papers = pgTable("papers", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: ["uploaded", "external", "milestone"] }).notNull().default("uploaded"),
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
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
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
  step: text("step", { enum: ["fetch_pdf", "extract", "metadata", "embed", "reception", "graph", "wiki"] }).notNull(),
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
  // react-pdf-highlighter의 ScaledPosition 원본 그대로 (복원에 필요한 전부)
  position: jsonb("position").$type<Record<string, unknown>>().notNull(),
  selectedText: text("selected_text").notNull(),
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
  citingTitle: text("citing_title"),
  // 인용 엣지의 노드 조인 원천 (S2 응답에 이미 포함 — 추가 API 비용 없음)
  citingS2Id: text("citing_s2_id"),
  citingArxivId: text("citing_arxiv_id"),
  url: text("url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const activityLog = pgTable("activity_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  action: text("action", { enum: ["wiki_update", "graph_update", "embed"] }).notNull(),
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
