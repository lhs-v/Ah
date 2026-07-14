ALTER TABLE "authors" DROP CONSTRAINT "authors_name_unique";--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "s2_author_id" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "h_index" integer;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "paper_count" integer;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "citation_count" integer;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "author_fetched_at" timestamp;--> statement-breakpoint
ALTER TABLE "authors" ADD CONSTRAINT "authors_s2_author_id_unique" UNIQUE("s2_author_id");