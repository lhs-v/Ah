CREATE TABLE "entity_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"section_key" text NOT NULL,
	"action" text NOT NULL,
	"before" text,
	"after" text,
	"reason" text,
	"source_paper_id" uuid,
	"reviewed_paper_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_sections" (
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"section_key" text NOT NULL,
	"text" text NOT NULL,
	"actor" text NOT NULL,
	"locked_at" timestamp,
	"pass_d_version" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "entity_sections_entity_kind_entity_id_section_key_pk" PRIMARY KEY("entity_kind","entity_id","section_key")
);
--> statement-breakpoint
ALTER TABLE "entity_revisions" ADD CONSTRAINT "entity_revisions_source_paper_id_papers_id_fk" FOREIGN KEY ("source_paper_id") REFERENCES "public"."papers"("id") ON DELETE set null ON UPDATE no action;