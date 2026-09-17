CREATE TABLE "institution_alias_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raw" text NOT NULL,
	"action" text NOT NULL,
	"before_id" uuid,
	"after_id" uuid,
	"reason" text,
	"evidence" jsonb,
	"actor" text NOT NULL,
	"reverted_by_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "institution_aliases" (
	"raw" text PRIMARY KEY NOT NULL,
	"institution_id" uuid,
	"source" text NOT NULL,
	"verify_attempts" integer DEFAULT 0 NOT NULL,
	"decided_at" timestamp,
	"layer" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "institutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"merged_into_id" uuid,
	"links" jsonb,
	"profile_checked_at" timestamp,
	"verify_attempts" integer DEFAULT 0 NOT NULL,
	"profile_refresh_requested_at" timestamp,
	"profile_snapshot" jsonb,
	"profile_snapshot_at_refresh" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "institutions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "paper_institutions" (
	"paper_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	"via" text NOT NULL,
	"author_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "paper_institutions_paper_id_institution_id_pk" PRIMARY KEY("paper_id","institution_id")
);
--> statement-breakpoint
ALTER TABLE "institution_alias_revisions" ADD CONSTRAINT "institution_alias_revisions_raw_institution_aliases_raw_fk" FOREIGN KEY ("raw") REFERENCES "public"."institution_aliases"("raw") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_alias_revisions" ADD CONSTRAINT "institution_alias_revisions_reverted_by_id_institution_alias_revisions_id_fk" FOREIGN KEY ("reverted_by_id") REFERENCES "public"."institution_alias_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_aliases" ADD CONSTRAINT "institution_aliases_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_parent_id_institutions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_merged_into_id_institutions_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "institution_alias_revisions_raw_created_idx" ON "institution_alias_revisions" USING btree ("raw","created_at");--> statement-breakpoint
CREATE INDEX "institutions_verify_queue_idx" ON "institutions" USING btree ("profile_checked_at","profile_refresh_requested_at");