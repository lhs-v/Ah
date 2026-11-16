CREATE TABLE "entity_relations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"object_institution_id" uuid,
	"object_raw" text,
	"valid_from" date,
	"valid_to" date,
	"source" text NOT NULL,
	"paper_id" uuid,
	"paper_version" text,
	"evidence" jsonb,
	"superseded_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "entity_relations_same_uq" UNIQUE NULLS NOT DISTINCT("subject_kind","subject_id","kind","object_institution_id","object_raw","valid_from","source","paper_id","paper_version","superseded_by"),
	CONSTRAINT "entity_relations_shape" CHECK ((
      "entity_relations"."subject_kind" = 'author' and "entity_relations"."kind" in ('affiliated_with')
        and "entity_relations"."object_institution_id" is null and "entity_relations"."object_raw" is not null and btrim("entity_relations"."object_raw") <> ''
        and "entity_relations"."source" in ('paper_version', 'now_at', 'author_verify', 'user')
    ) or (
      "entity_relations"."subject_kind" = 'institution' and "entity_relations"."kind" in ('part_of', 'merged_into', 'renamed_to', 'spun_out_of')
        and "entity_relations"."object_institution_id" is not null and "entity_relations"."object_raw" is null and "entity_relations"."object_institution_id" <> "entity_relations"."subject_id"
        and "entity_relations"."source" in ('seed', 'llm', 'user')
    )),
	CONSTRAINT "entity_relations_paper" CHECK (("entity_relations"."source" in ('paper_version', 'now_at')) = ("entity_relations"."paper_id" is not null)
      and ("entity_relations"."paper_version" is null or "entity_relations"."paper_id" is not null)
      and ("entity_relations"."source" <> 'paper_version' or "entity_relations"."paper_version" is not null)),
	CONSTRAINT "entity_relations_period" CHECK ("entity_relations"."valid_from" is null or "entity_relations"."valid_to" is null or "entity_relations"."valid_to" >= "entity_relations"."valid_from")
);
--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "first_page_v1" text;--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_object_institution_id_institutions_id_fk" FOREIGN KEY ("object_institution_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_superseded_by_entity_relations_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."entity_relations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entity_relations_subject_idx" ON "entity_relations" USING btree ("subject_kind","subject_id","kind");--> statement-breakpoint
CREATE INDEX "entity_relations_object_idx" ON "entity_relations" USING btree ("object_institution_id");--> statement-breakpoint
CREATE INDEX "entity_relations_paper_idx" ON "entity_relations" USING btree ("paper_id");