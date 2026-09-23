CREATE TABLE "job_policy" (
	"job_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"per_hour" integer,
	"interval_days" integer,
	"provider" text,
	"model" text,
	"effort" text,
	"manual_requested_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_policy" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"provider" text DEFAULT 'claude' NOT NULL,
	"fallback" boolean DEFAULT true NOT NULL,
	"claude_model" text,
	"claude_effort" text,
	"codex_model" text,
	"codex_effort" text,
	"window_start_hour" integer DEFAULT 0 NOT NULL,
	"window_end_hour" integer DEFAULT 0 NOT NULL,
	"daily_cap" integer,
	"paused_claude_until" timestamp,
	"paused_codex_until" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "unit_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "model" text;
--> statement-breakpoint
-- backfill(0051) note_run_policy 한 행 → llm_policy 한 행(스펙 §4). 규칙:
--   (1) provider·fallback·codex_model·창 2칸은 그대로. 창을 새 기본 0·0으로 덮지 않는다 — 사람이 고른 값이다.
--   (2) model → claude_model, effort → claude_effort. 구 표의 model은 claude 전용이었고 effort는 claude 어휘였다.
--       codex_effort는 NULL(= codex CLI 기본) — 구 effort를 복제하면 스펙 §1의 어휘 누수를 새 표로 옮긴다.
--   (3) paused_reason 'limit:<p>' → paused_<p>_until = COALESCE(reset_at, now() + 1시간). 새 표에는 "수동 재개까지"
--       칸이 없어(null = 정지 아님) 재설정 시각을 모르면 보수적으로 1시간 뒤 자동 재개한다 — 여전히 막혀 있으면
--       첫 호출이 다시 정지시킨다. 사유가 NULL이거나 형식이 다르면 정지로 읽지 않는다.
--   (4) limit_per_run·enrich_limit_per_run·verify_limit_per_run(회차 단위 예산 3종)은 옮기지 않는다 — job_policy의
--       per_hour/interval_days는 시간당·일 단위라 회차 숫자를 그대로 넣으면 뜻이 바뀐다(메타 기본값을 쓴다).
--       enabled만 예외(R3 — 검사관 A8/B9, 아래 둘째 INSERT): note_run_policy.enabled=false였으면 꺼 둔 러너가
--       이 병합만으로 조용히 켜지지 않도록 JOB_IDS 14개 전부에 enabled=false 행을 심는다. enabled=true(또는
--       구 행 없음)면 그 INSERT도 0행 — job_policy는 그대로 비어 있다(로더가 필요할 때 기본값을 읽는다).
--   (5) 구 행이 없으면 아무것도 넣지 않는다(로더가 기본 행을 만든다). 이미 행이 있으면 건드리지 않는다(재실행 안전).
--   note_run_policy DROP은 여기 없다 — 소비처가 걷히는 T10의 0052가 한다(파일 순서가 곧 "백필 → DROP" 순서).
INSERT INTO "llm_policy" (
	"id", "provider", "fallback", "claude_model", "claude_effort", "codex_model", "codex_effort",
	"window_start_hour", "window_end_hour", "daily_cap", "paused_claude_until", "paused_codex_until", "updated_at"
)
SELECT
	'default', n."provider", n."fallback", n."model", n."effort", n."codex_model", NULL,
	n."window_start_hour", n."window_end_hour", NULL,
	CASE WHEN n."paused_reason" = 'limit:claude' THEN COALESCE(n."reset_at", now() + interval '1 hour') END,
	CASE WHEN n."paused_reason" = 'limit:codex' THEN COALESCE(n."reset_at", now() + interval '1 hour') END,
	now()
FROM "note_run_policy" n
WHERE n."id" = 'default'
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- backfill(0051) note_run_policy.enabled=false → job_policy 14행 enabled=false(R3 — 검사관 A8/B9·규칙 (4) 참조).
--   JOB_IDS(src/jobs/ids.ts) 계약 순서 그대로 나열 — 과거 이름(weekly·evolution·notes)은 job_policy가 받지
--   않는다(정책은 현행 id만 가진다). 조건이 거짓이면(enabled=true 또는 구 행 없음) 0행 — job_policy는
--   그대로 비어 있고, 그건 "메타 기본값을 쓴다"는 뜻이라 옮기지 않은 것과 같은 결과다.
INSERT INTO "job_policy" ("job_id", "enabled")
SELECT unnest(ARRAY['note','suggest','enrich','verify.benchmark','verify.author','verify.institution',
                     'curate','judge','cwc','github','conferences','s2','authors','rebuild']), false
FROM "note_run_policy" n
WHERE n."id" = 'default' AND n."enabled" = false
ON CONFLICT ("job_id") DO NOTHING;
