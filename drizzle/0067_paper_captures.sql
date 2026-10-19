CREATE TABLE "paper_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid,
	"ref_raw" text NOT NULL,
	"resolved_by" text NOT NULL,
	"why" text NOT NULL,
	"surface" text,
	"topic" text,
	"captured_at" timestamp DEFAULT now() NOT NULL,
	"undone_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "paper_captures" ADD CONSTRAINT "paper_captures_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paper_captures_paper_idx" ON "paper_captures" USING btree ("paper_id");--> statement-breakpoint
CREATE INDEX "paper_captures_captured_idx" ON "paper_captures" USING btree ("captured_at");