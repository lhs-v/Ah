CREATE TABLE "author_identity_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"action" text NOT NULL,
	"verdict" text,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"evidence" jsonb,
	"actor" text NOT NULL,
	"reverted_by_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "s2_affiliations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "s2_homepage" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "profile_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "identity_verdict" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "identity_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "verify_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "profile_refresh_requested_at" timestamp;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "s2_id_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "links" jsonb;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "current_affiliation" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "profile_snapshot_at_refresh" jsonb;--> statement-breakpoint
ALTER TABLE "author_identity_revisions" ADD CONSTRAINT "author_identity_revisions_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "author_identity_revisions" ADD CONSTRAINT "author_identity_revisions_reverted_by_id_author_identity_revisions_id_fk" FOREIGN KEY ("reverted_by_id") REFERENCES "public"."author_identity_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "author_identity_revisions_author_created_idx" ON "author_identity_revisions" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE INDEX "authors_verify_queue_idx" ON "authors" USING btree ("identity_checked_at","profile_refresh_requested_at");--> statement-breakpoint
-- 저자 slug 백필(저자 사이클 §3.1 — 수기): kebab(name) = lower → 비영숫자 연속을 '-'로 → 양끝 '-' trim.
-- 빈 base(비라틴 표기 등)는 'author-' || id 앞 8자. 충돌은 같은 base 안에서 row_number(id 순) 접미('-2'…).
-- 코드의 authorSlug()(src/ingest/authors.ts)와 **같은 규칙** — 백필 행과 신규 행이 한 문법을 쓴다
-- (계약 테스트: tests/ingest/authors.test.ts "0045 slug 백필 SQL"이 이 문장을 그대로 PGlite에 돌린다).
-- 컬럼은 위에서 NULL 허용으로 추가했다 — 실DB 4,050행에 NOT NULL 즉시 추가는 실패한다. 채운 뒤 아래에서
-- NOT NULL·UNIQUE를 건다. 적용은 코디네이터만(운영 순서 §12 — 마이그레이션 선적용 함정).
WITH base AS (
  SELECT id,
         NULLIF(btrim(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), '-'), '') AS b
  FROM "authors"
), keyed AS (
  SELECT id, COALESCE(b, 'author-' || left(id::text, 8)) AS b FROM base
), ranked AS (
  SELECT id, b, row_number() OVER (PARTITION BY b ORDER BY id) AS rn FROM keyed
)
UPDATE "authors" a
SET "slug" = CASE WHEN r.rn = 1 THEN r.b ELSE r.b || '-' || r.rn END
FROM ranked r
WHERE r.id = a.id;--> statement-breakpoint
ALTER TABLE "authors" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "authors" ADD CONSTRAINT "authors_slug_unique" UNIQUE("slug");