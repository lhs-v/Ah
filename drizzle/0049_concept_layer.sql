CREATE TABLE "method_embeddings" (
	"method_id" uuid PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"vector" jsonb NOT NULL,
	"text_hash" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "method_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"method_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"actor" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"evidence" jsonb,
	"reverted_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN IF NOT EXISTS "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "created_by" text DEFAULT 'cwc' NOT NULL;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "first_paper_id" uuid;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "created_reason" text;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "method_embeddings" ADD CONSTRAINT "method_embeddings_method_id_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "method_revisions" ADD CONSTRAINT "method_revisions_method_id_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "method_revisions" ADD CONSTRAINT "method_revisions_reverted_by_method_revisions_id_fk" FOREIGN KEY ("reverted_by") REFERENCES "public"."method_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "method_revisions_method_created_idx" ON "method_revisions" USING btree ("method_id","created_at");--> statement-breakpoint
CREATE INDEX "method_revisions_status_created_idx" ON "method_revisions" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "methods" ADD CONSTRAINT "methods_first_paper_id_papers_id_fk" FOREIGN KEY ("first_paper_id") REFERENCES "public"."papers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "methods" ADD CONSTRAINT "methods_merged_into_id_methods_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."methods"("id") ON DELETE set null ON UPDATE no action;