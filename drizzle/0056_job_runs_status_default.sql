ALTER TABLE "job_runs" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
-- audit A34: 0051 백필(note_run_policy.enabled=false일 때 14행)이 넣었을 수 있는 enum 밖 'judge' 행(2026-09-24 은퇴).
-- 지금은 policy.ts가 isJobId로 버려 무해하지만, 표가 JOB_IDS와 같은 집합이 되게 지운다.
DELETE FROM "job_policy" WHERE "job_id" = 'judge';
