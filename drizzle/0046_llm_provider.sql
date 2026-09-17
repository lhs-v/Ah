ALTER TABLE "note_run_policy" ADD COLUMN "provider" text DEFAULT 'claude' NOT NULL;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "fallback" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "codex_model" text;