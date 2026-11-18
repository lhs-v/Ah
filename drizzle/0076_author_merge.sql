CREATE TABLE "author_merge_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canonical_id" uuid NOT NULL,
	"absorbed_id" uuid NOT NULL,
	"evidence" jsonb NOT NULL,
	"computed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "author_merge_candidates_two" CHECK ("author_merge_candidates"."canonical_id" <> "author_merge_candidates"."absorbed_id")
);
--> statement-breakpoint
ALTER TABLE "entity_relations" DROP CONSTRAINT "entity_relations_same_uq";--> statement-breakpoint
ALTER TABLE "entity_relations" DROP CONSTRAINT "entity_relations_shape";--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "identity_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "legacy_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "entity_relations" ADD COLUMN "object_author_id" uuid;--> statement-breakpoint
ALTER TABLE "paper_authors" ADD COLUMN "listed_name" text;--> statement-breakpoint
ALTER TABLE "paper_authors" ADD COLUMN "listed_s2_author_id" text;--> statement-breakpoint
ALTER TABLE "author_merge_candidates" ADD CONSTRAINT "author_merge_candidates_canonical_id_authors_id_fk" FOREIGN KEY ("canonical_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "author_merge_candidates" ADD CONSTRAINT "author_merge_candidates_absorbed_id_authors_id_fk" FOREIGN KEY ("absorbed_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "author_merge_candidates_pair_uq" ON "author_merge_candidates" USING btree ("canonical_id","absorbed_id");--> statement-breakpoint
ALTER TABLE "authors" ADD CONSTRAINT "authors_merged_into_id_authors_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."authors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_object_author_id_authors_id_fk" FOREIGN KEY ("object_author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "authors_merged_into_idx" ON "authors" USING btree ("merged_into_id");--> statement-breakpoint
CREATE INDEX "entity_relations_object_author_idx" ON "entity_relations" USING btree ("object_author_id");--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_same_uq" UNIQUE NULLS NOT DISTINCT("subject_kind","subject_id","kind","object_institution_id","object_author_id","object_raw","valid_from","source","paper_id","paper_version","superseded_by");--> statement-breakpoint
ALTER TABLE "entity_relations" ADD CONSTRAINT "entity_relations_shape" CHECK ((
      "entity_relations"."subject_kind" = 'author' and "entity_relations"."kind" in ('affiliated_with')
        and "entity_relations"."object_institution_id" is null and "entity_relations"."object_author_id" is null and "entity_relations"."object_raw" is not null and btrim("entity_relations"."object_raw") <> ''
        and "entity_relations"."source" in ('paper_version', 'now_at', 'author_verify', 'user')
    ) or (
      "entity_relations"."subject_kind" = 'author' and "entity_relations"."kind" in ('merged_into', 'distinct_from')
        and "entity_relations"."object_author_id" is not null and "entity_relations"."object_author_id" <> "entity_relations"."subject_id" and "entity_relations"."object_institution_id" is null and "entity_relations"."object_raw" is null
        and "entity_relations"."source" in ('auto', 'user')
    ) or (
      "entity_relations"."subject_kind" = 'institution' and "entity_relations"."kind" in ('part_of', 'merged_into', 'renamed_to', 'spun_out_of')
        and "entity_relations"."object_institution_id" is not null and "entity_relations"."object_author_id" is null and "entity_relations"."object_raw" is null and "entity_relations"."object_institution_id" <> "entity_relations"."subject_id"
        and "entity_relations"."source" in ('seed', 'llm', 'user')
    ));--> statement-breakpoint
-- 수기 백필(저자 스펙 §17.3) — 지금의 aliases를 원천 둘로 가른다. aliases 칸 자체는 그대로 둔다(그 집합이 곧 identity ∪ legacy라 캐시가 맞다).
--   identity_aliases = 정체성 원장(author_identity_revisions — 되돌리지 않은 행)이 들인 이름: after.aliases에 있고 before.aliases에 없던 것 ·
--                      이름을 바꾼 행(after.name ≠ before.name)의 before.name. 그중 지금 aliases에 남아 있는 것만(그 뒤 사람이 바꾼 값을 따른다).
--   legacy_aliases   = 그 밖의 지금 aliases(같은 S2 id가 다른 표기로 왔을 때 resolveAuthor가 덧붙인 값 — 어느 논문의 표기인지 모른다).
UPDATE "authors" AS a SET
  "identity_aliases" = coalesce((
    SELECT jsonb_agg(x.v ORDER BY x.ord) FROM jsonb_array_elements_text(a."aliases") WITH ORDINALITY AS x(v, ord)
    WHERE EXISTS (
      SELECT 1 FROM "author_identity_revisions" r
      WHERE r."author_id" = a."id" AND r."reverted_by_id" IS NULL AND (
        (coalesce(r."after" -> 'aliases', '[]'::jsonb) @> jsonb_build_array(x.v)
          AND NOT coalesce(r."before" -> 'aliases', '[]'::jsonb) @> jsonb_build_array(x.v))
        OR (r."before" IS NOT NULL AND r."after" IS NOT NULL AND r."before" ->> 'name' = x.v
          AND (r."after" ->> 'name') IS DISTINCT FROM (r."before" ->> 'name'))
      )
    )
  ), '[]'::jsonb),
  "legacy_aliases" = coalesce((
    SELECT jsonb_agg(x.v ORDER BY x.ord) FROM jsonb_array_elements_text(a."aliases") WITH ORDINALITY AS x(v, ord)
    WHERE NOT EXISTS (
      SELECT 1 FROM "author_identity_revisions" r
      WHERE r."author_id" = a."id" AND r."reverted_by_id" IS NULL AND (
        (coalesce(r."after" -> 'aliases', '[]'::jsonb) @> jsonb_build_array(x.v)
          AND NOT coalesce(r."before" -> 'aliases', '[]'::jsonb) @> jsonb_build_array(x.v))
        OR (r."before" IS NOT NULL AND r."after" IS NOT NULL AND r."before" ->> 'name' = x.v
          AND (r."after" ->> 'name') IS DISTINCT FROM (r."before" ->> 'name'))
      )
    )
  ), '[]'::jsonb)
WHERE a."aliases" <> '[]'::jsonb;
