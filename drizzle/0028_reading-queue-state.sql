-- G-2c 읽기 큐(2026-07-22): papers.queue_state — 사람 판단 컬럼(null=자동 / 'pinned'=주력 / 'later'=나중에).
ALTER TABLE "papers" ADD COLUMN "queue_state" text;
