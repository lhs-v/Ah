-- 감사 B6 이월 6: 구 성공 표지 job_runs.ok 삭제 — 읽는 소비자 0(audit A33), 진실은 status + finished_at 한 칸.
-- 적용 순서(코디네이터): ok를 더는 쓰지 않는 새 코드로 데몬 재시작 → 이 마이그레이션.
ALTER TABLE "job_runs" DROP COLUMN "ok";