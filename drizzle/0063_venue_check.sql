ALTER TABLE "papers" ADD COLUMN "venue_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_check" jsonb;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "venue_verify_attempts" integer DEFAULT 0 NOT NULL;