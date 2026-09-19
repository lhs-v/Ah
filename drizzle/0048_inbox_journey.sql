ALTER TABLE "job_runs" ADD COLUMN "status" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "paused_reason" text;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "paused_at" timestamp;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "reset_at" timestamp;--> statement-breakpoint
ALTER TABLE "paper_events" ADD COLUMN "acknowledged_at" timestamp;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "meta_source" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "meta_confirmed_at" timestamp;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "triage_confirmed_at" timestamp;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "why_note" text;--> statement-breakpoint
ALTER TABLE "paper_notes" RENAME COLUMN "pass_b_version" TO "suggest_version";--> statement-breakpoint
UPDATE "job_runs" SET "status"='failed' WHERE "ok"=false AND "finished_at" IS NOT NULL;