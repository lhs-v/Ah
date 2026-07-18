CREATE TABLE "conference_syncs" (
	"slug" text PRIMARY KEY NOT NULL,
	"hf_dataset" text NOT NULL,
	"sha" text,
	"short_name" text NOT NULL,
	"year" integer NOT NULL,
	"paper_count" integer,
	"synced_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"short_name" text NOT NULL,
	"full_name" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"s2_venue_id" text,
	"url" text,
	CONSTRAINT "venues_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_id" uuid;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_year" integer;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_note" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_source" text;--> statement-breakpoint
ALTER TABLE "papers" ADD CONSTRAINT "papers_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;