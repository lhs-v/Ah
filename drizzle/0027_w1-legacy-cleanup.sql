ALTER TABLE "paper_references" DROP COLUMN "intent";
--> statement-breakpoint
-- W1-E22/E23 데이터 정리(2026-07-22): 코드 enum에서 제거된 값의 잔존 행 소거.
--   edges.type='citation'은 07-18h 캐시 폐지·0024 정리로 0이어야 하나(생성 시점 DB 미가동으로 실측 불가) 방어적으로 소거.
DELETE FROM "edges" WHERE "type" = 'citation';
--> statement-breakpoint
-- activity_log의 milestone_* 행: 이정표 제안 시스템 완전 철거(07-18i, 0025)의 미정리 잔재.
DELETE FROM "activity_log" WHERE "action" IN ('milestone_propose', 'milestone_decide');
