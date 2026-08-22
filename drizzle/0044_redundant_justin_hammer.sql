-- V 큐(검증 라인 — 신규 벤치마크 제안 자동 검증) 회차 예산을 정책 행에 붙인다(2026-08-16).
-- 논문(limit_per_run)·개념(enrich_limit_per_run)과 **세 번째 별개 컬럼**인 이유: 단위가 논문도
-- 개념도 아닌 "제안 slug 1종"이고 1종 = claude -p 1회(WebSearch)라 한 숫자로 합치면 회당 호출 수
-- 예측이 깨진다(검증 라인 설계 §3).
--
-- DEFAULT 0 = **끔**(0041의 enrich와 동형). 이 컬럼이 채워지는 순간 예약 러너(--pass 미전달 = both)가
-- V 큐를 포함하게 되는데, 사람이 산출을 한 번도 검수하기 전에 배치가 먼저 도는 것을 막는다.
-- 기존 정책 행은 싱글턴 1행이라 이 DEFAULT가 그대로 채우고, 코디네이터가 1종 실측 후 /status에서 올린다.
-- (코드의 DEFAULT_POLICY.verifyLimitPerRun과 같은 값이어야 한다 — 갈리면 러너가 모르는 값으로 돈다.)
ALTER TABLE "note_run_policy" ADD COLUMN "verify_limit_per_run" integer DEFAULT 0 NOT NULL;
