ALTER TABLE "papers" ADD COLUMN "entry_via" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "entry_by" text;--> statement-breakpoint
-- Backfill (runs once, with this migration). Each step only touches rows still null, so the order below is the precedence.
-- 1) corpus seed: corpus_axis is set only by seedCorpus.
UPDATE "papers" SET "entry_via" = 'seed', "entry_by" = 'job' WHERE "entry_via" IS NULL AND "corpus_axis" IS NOT NULL;--> statement-breakpoint
-- 2) upload dock PDF: kind 'uploaded' is set only by createPaperFromUpload (column default).
UPDATE "papers" SET "entry_via" = 'dock_pdf', "entry_by" = 'user' WHERE "entry_via" IS NULL AND "kind" = 'uploaded';--> statement-breakpoint
-- 3) chat capture: the paper has a capture ledger row (paper_captures, 0067).
UPDATE "papers" SET "entry_via" = 'chat_capture', "entry_by" = 'agent' WHERE "entry_via" IS NULL AND EXISTS (SELECT 1 FROM "paper_captures" c WHERE c."paper_id" = "papers"."id");--> statement-breakpoint
-- 4) the rest: GUESSED as upload dock arXiv input. After the fact, an external paper from the dock arXiv input and one from the
--    citation-gap "+ collect" look the same (both kind 'external', no ledger) - which is exactly why entry_via exists from now on.
UPDATE "papers" SET "entry_via" = 'dock_arxiv', "entry_by" = 'user' WHERE "entry_via" IS NULL;
