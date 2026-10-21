CREATE TABLE "interest_profile" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"profile" jsonb NOT NULL,
	"computed_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recommendation_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"trigger" text NOT NULL,
	"profile" jsonb NOT NULL,
	"pool_size" integer NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "recommendation_candidates" (
	"s2_id" text PRIMARY KEY NOT NULL,
	"arxiv_id" text,
	"title" text,
	"abstract" text,
	"year" integer,
	"first_author" text,
	"citation_count" integer,
	"counted_at" timestamp,
	"prev_citation_count" integer,
	"prev_counted_at" timestamp,
	"sources" jsonb NOT NULL,
	"structural" real DEFAULT 0 NOT NULL,
	"detail_fetched_at" timestamp,
	"title_only" boolean DEFAULT false NOT NULL,
	"embedding" jsonb,
	"embedding_model" text,
	"first_seen_at" timestamp DEFAULT now() NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	"excluded_reason" text
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"s2_id" text NOT NULL,
	"arxiv_id" text,
	"title" text NOT NULL,
	"year" integer,
	"citation_count" integer,
	"slot" text NOT NULL,
	"score" real NOT NULL,
	"components" jsonb NOT NULL,
	"reason" text NOT NULL,
	"shown_at" timestamp,
	"action" text,
	"acted_at" timestamp,
	"paper_id" uuid
);
--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_batch_id_recommendation_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."recommendation_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recommendations_batch_idx" ON "recommendations" USING btree ("batch_id");