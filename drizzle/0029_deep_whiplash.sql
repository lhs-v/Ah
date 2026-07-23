CREATE TABLE "paper_notes" (
	"paper_id" uuid PRIMARY KEY NOT NULL,
	"sections" jsonb NOT NULL,
	"signals" jsonb NOT NULL,
	"context_snapshot" jsonb NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "paper_notes" ADD CONSTRAINT "paper_notes_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;