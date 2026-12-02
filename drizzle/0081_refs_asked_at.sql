ALTER TABLE "papers" ADD COLUMN "s2_references_asked_at" timestamp;--> statement-breakpoint
-- 수기 백필(2026-12-02 — 참고문헌 다시 묻기 30일 간격, src/ingest/harvest.ts referencesWanted): S2분 참고문헌 행이 없는 논문은 지금까지
--   수확마다 참고문헌을 물었으므로(종전 규칙 — S2분 행이 있어야만 건너뛰었다) 마지막으로 물은 때 = 마지막 수확 시각이다. S2분 행이 있는 논문은
--   수가 바뀔 때만 물어 언제 물었는지 모른다 — 비워 둔다(규칙도 이 칸을 보지 않는다). 수확한 적 없는 논문도 비운다.
UPDATE "papers" SET "s2_references_asked_at" = "s2_fetched_at"
WHERE "s2_fetched_at" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "paper_references" r WHERE r."paper_id" = "papers"."id" AND r."source" = 's2');
