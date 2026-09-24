ALTER TABLE "paper_authors" ADD COLUMN "affiliations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- 백필(기관 후속 ⑤ — 손질): 기존 행은 첫 소속만 있었다 → 배열 [affiliation]과 동치. 재구축·씨앗은 이 배열만 읽는다.
UPDATE "paper_authors" SET "affiliations" = jsonb_build_array("affiliation") WHERE "affiliation" IS NOT NULL;
