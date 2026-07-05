import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey } from "drizzle-orm/pg-core";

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
  step: text("step", { enum: ["extract", "metadata"] }).notNull(),
  status: text("status", { enum: ["pending", "running", "done", "failed"] })
    .notNull()
    .default("pending"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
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
