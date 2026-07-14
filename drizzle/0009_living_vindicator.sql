ALTER TABLE "paper_references" ADD COLUMN "cited_title" text;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "cited_year" integer;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "cited_authors" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "cited_citation_count" integer;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "cited_open_access_pdf_url" text;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "cited_doi" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "citation_count" integer;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "influential_citation_count" integer;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "reference_count" integer;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "fields_of_study" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "tldr" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "doi" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "open_access_pdf_url" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "citation_years" jsonb;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "s2_fetched_at" timestamp;