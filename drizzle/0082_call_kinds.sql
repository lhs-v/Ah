CREATE TABLE "llm_kind_policy" (
	"kind_id" text PRIMARY KEY NOT NULL,
	"provider" text,
	"model" text,
	"effort" text,
	"fallback_provider" text,
	"fallback_model" text,
	"fallback_effort" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_policy" ADD COLUMN "fallback_provider" text;--> statement-breakpoint
ALTER TABLE "job_policy" ADD COLUMN "fallback_model" text;--> statement-breakpoint
ALTER TABLE "job_policy" ADD COLUMN "fallback_effort" text;--> statement-breakpoint
-- 수기 백필(2026-12-06 — 추천표와 같은 덮어쓰기를 지운다 · 설계 §5.1)
--   이 마이그레이션 뒤 잡 칸이 비면 추천표(src/jobs/model-recommendations.json)를 읽는다. 운영 job_policy의 2026-12-05 덮어쓰기 7행은 추천표와 같은 값이라
--   그대로 두면 추천표가 바뀌어도 따라가지 못한다 — 추천표와 같은 덮어쓰기만 model · effort를 비운다. 사람이 다르게 둔 값(다른 모델 · 다른 effort)과 켜짐 ·
--   시간당 상한 · 주기 · 수동 표지 · 저장 시각은 건드리지 않는다. 새 표(llm_kind_policy)와 폴백 칸은 비어 시작한다.
--   목록 = 그 잡이 집인 모든 종류가 같은 추천을 가진 (잡, 공급자)다(2026-12-05 비교 — tests/db/migration-0082.test.ts가 추천표의 비교 날짜가 같은 동안 견준다).
--   기관 검증(verify.institution)은 종류끼리 달라(기관 프로필 쓰기에는 추천이 없다) 목록에 없고, 그 잡의 덮어쓰기는 그대로 남는다.
--   그렇게 비운 행의 공급자가 전역(llm_policy)과 같으면 공급자도 함께 비운다 — 남겨도 실효값이 같다. 전역 행이 없으면 비우지 않는다.
--   이 문장이 고른 행만 건드린다: 공급자만 둔 행(model · effort가 이미 빈)은 사람이 그 잡을 그 공급자에 묶어 둔 것일 수 있어 — 전역을 바꾸면 달라진다 — 그대로 둔다(최종 검토 2026-12-06).
UPDATE "job_policy" AS p SET
  "model" = NULL, "effort" = NULL,
  "provider" = CASE WHEN p."provider" = (SELECT "provider" FROM "llm_policy" WHERE "id" = 'default') THEN NULL ELSE p."provider" END
FROM (VALUES
  ('note', 'codex', 'gpt-6.2-sol', 'low'), ('suggest', 'codex', 'gpt-6.2-sol', 'low'), ('enrich', 'codex', 'gpt-6.2-sol', 'low'), ('verify.benchmark', 'codex', 'gpt-6.2-sol', 'low'),
  ('verify.author', 'codex', 'gpt-6.1-terra', 'low'), ('verify.venue', 'codex', 'gpt-6.1-terra', 'low'), ('affiliations', 'codex', 'gpt-6.1-terra', 'low'),
  ('verify.citation', 'codex', 'gpt-6.2-astra', 'low'), ('curate', 'codex', 'gpt-6.2-astra', 'low'), ('recommend', 'codex', 'gpt-6.2-astra', 'low'),
  ('note', 'claude', 'sonnet', 'medium'), ('verify.benchmark', 'claude', 'sonnet', 'medium'), ('verify.venue', 'claude', 'sonnet', 'medium'),
  ('affiliations', 'claude', 'sonnet', 'medium'), ('curate', 'claude', 'sonnet', 'medium'), ('recommend', 'claude', 'sonnet', 'medium'),
  ('suggest', 'claude', 'opus', 'high'), ('verify.author', 'claude', 'opus', 'high'), ('verify.citation', 'claude', 'opus', 'high'),
  ('enrich', 'claude', 'opus', 'medium')
) AS r("job_id", "provider", "model", "effort")
WHERE p."job_id" = r."job_id" AND p."provider" = r."provider" AND p."model" = r."model" AND p."effort" = r."effort";
