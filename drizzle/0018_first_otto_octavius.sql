ALTER TABLE "papers" ADD COLUMN "map_status" text DEFAULT 'pending_entry' NOT NULL;--> statement-breakpoint
-- F-1 §6.6 백필: 이 마이그레이션 이전에 존재하던 전 논문은 지도 실물(active).
--   신규 컬럼 기본값은 pending_entry(신규 수집분 = 도착 라운지 대상)이나, 기존 전량은 이미 지도에 있었으므로 active로.
UPDATE "papers" SET "map_status" = 'active';
