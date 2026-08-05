-- Pass D 회차 예산(개념·분야 수)을 정책 행에 붙인다(2026-08-05).
-- 논문 예산(limit_per_run)과 **별개 컬럼**인 이유: 단위가 다르고(논문 vs 개념·분야) 논문 1편은
-- claude -p 2회, 개념 1종은 1회라 한 숫자로 합치면 회당 호출 수 예측이 깨진다(설계 §8).
--
-- DEFAULT 0 = **끔**. 이 컬럼이 채워지는 순간 예약 러너(--pass 미전달 = both)가 Pass D를 포함하게
-- 되는데, 스케줄 간격이 1시간이라 기본값이 5면 사람이 산출을 한 번도 보기 전에 하루 120회 호출이
-- 나간다. 기존 정책 행은 싱글턴 1행이라 이 DEFAULT가 그대로 채우고, 사용자가 /status에서 올린다.
-- (코드의 DEFAULT_POLICY.enrichLimitPerRun과 같은 값이어야 한다 — 갈리면 러너가 모르는 값으로 돈다.)
ALTER TABLE "note_run_policy" ADD COLUMN "enrich_limit_per_run" integer DEFAULT 0 NOT NULL;
