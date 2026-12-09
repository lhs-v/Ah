ALTER TABLE "llm_policy" ADD COLUMN "fallback_provider" text DEFAULT 'codex';--> statement-breakpoint
ALTER TABLE "llm_policy" ADD COLUMN "agy_model" text;--> statement-breakpoint
ALTER TABLE "llm_policy" ADD COLUMN "agy_effort" text;--> statement-breakpoint
-- 수기 백필(2026-12-09 — 공급자 셋을 같은 줄에): 옛 폴백 스위치(fallback)가 켜져 있던 행은 그때 쓰던 폴백 = 주의 반대편(claude ↔ codex — 0084 전 전역 주 공급자는 둘뿐)을
-- 그대로 적고, 꺼져 있던 행은 null(폴백 끔)이다. 그래서 이 마이그레이션만으로 실효 폴백은 바뀌지 않는다. 옛 칸은 0085가 지운다.
UPDATE "llm_policy" SET "fallback_provider" = CASE WHEN "fallback" THEN (CASE WHEN "provider" = 'codex' THEN 'claude' ELSE 'codex' END) ELSE NULL END;
