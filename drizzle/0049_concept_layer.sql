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
--> statement-breakpoint
-- backfill(0049) ① promoted 어휘는 사람이 만든 것이다(멘션 승격은 /inbox 승인 경로 — 스펙 §2.2).
UPDATE "methods" SET "created_by" = 'user' WHERE "origin" = 'promoted';--> statement-breakpoint
-- backfill(0049) ② 처음 나온 논문 = 그 개념 slug의 인박스 approved 행 중 최초(created_at). 인박스 행이
-- 계보 원장이라는 설계(§2.1)의 과거분 회수다. 안전 규칙 다섯: (1) uuid 형식이 아닌 payload는 제외한다
-- — 캐스트가 던지면 마이그레이션 전체가 멈춘다. (2) 사라진 논문은 제외한다(FK 위반 방지).
-- (3) 이미 값이 있는 행은 건드리지 않는다(재실행 안전). (4) slug는 교정 승인(approvedAs)을 **먼저**
-- 본다 — E-1 교정 승인 경로에서 실제로 만들어진 개념은 payload.slug가 아니라 approvedAs.slug다
-- (선례: src/corpus/backfill-link-quotes.ts:52 `payload.approvedAs?.slug ?? payload.slug`). 안 그러면
-- 교정된 카드가 엉뚱한 개념(또는 아무 개념도 아닌 slug)에 계보를 건다. (5) CWC 시드 개념은 제외한다
-- (origin='cwc') — 시드는 인박스가 만든 것이 아니므로 "처음 나온 논문"이 null인 게 사실이다. 같은 slug의
-- 승인 카드가 있더라도 그것은 **링크**의 근거지 생성의 근거가 아니다.
UPDATE "methods" AS m
SET "first_paper_id" = s."paper_id"
FROM (
	SELECT DISTINCT ON (v."slug") v."slug", v."paper_id"
	FROM (
		SELECT
			COALESCE(ci."payload"->'approvedAs'->>'slug', ci."payload"->>'slug') AS slug,
			(ci."payload"->>'paperId')::uuid AS paper_id,
			ci."created_at" AS created_at
		FROM "classify_inbox" ci
		WHERE ci."kind" = 'note_concept_link'
			AND ci."status" = 'approved'
			AND COALESCE(ci."payload"->'approvedAs'->>'slug', ci."payload"->>'slug') IS NOT NULL
			AND ci."payload"->>'paperId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	) AS v
	WHERE EXISTS (SELECT 1 FROM "papers" p WHERE p."id" = v."paper_id")
	ORDER BY v."slug", v."created_at" ASC
) AS s
WHERE m."slug" = s."slug" AND m."first_paper_id" IS NULL AND m."origin" <> 'cwc';
