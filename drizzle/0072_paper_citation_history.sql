CREATE TABLE "paper_citation_history" (
	"paper_id" uuid NOT NULL,
	"observed_at" timestamp NOT NULL,
	"citation_count" integer NOT NULL,
	CONSTRAINT "paper_citation_history_paper_id_observed_at_pk" PRIMARY KEY("paper_id","observed_at")
);
--> statement-breakpoint
ALTER TABLE "paper_citation_history" ADD CONSTRAINT "paper_citation_history_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Backfill (append-only): one first point per paper that already has a citation count, on the UTC day of the last S2 read
--    (s2_fetched_at, else created_at). observed_at is a UTC day boundary - the same rule as src/ingest/citation-history.ts.
INSERT INTO "paper_citation_history" ("paper_id", "observed_at", "citation_count")
SELECT "id", date_trunc('day', COALESCE("s2_fetched_at", "created_at")), "citation_count"
FROM "papers" WHERE "citation_count" IS NOT NULL
ON CONFLICT DO NOTHING;