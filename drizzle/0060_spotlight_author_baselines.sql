CREATE TABLE "spotlight_author_baselines" (
	"author_id" uuid PRIMARY KEY NOT NULL,
	"s2_author_id" text,
	"snapshot" jsonb NOT NULL,
	"taken_at" timestamp NOT NULL,
	"noted_at" timestamp,
	"reported_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spotlight_author_baselines" ADD CONSTRAINT "spotlight_author_baselines_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;