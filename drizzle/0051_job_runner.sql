CREATE TABLE "job_policy" (
	"job_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"per_hour" integer,
	"interval_days" integer,
	"provider" text,
	"model" text,
	"effort" text,
	"manual_requested_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_policy" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"provider" text DEFAULT 'claude' NOT NULL,
	"fallback" boolean DEFAULT true NOT NULL,
	"claude_model" text,
	"claude_effort" text,
	"codex_model" text,
	"codex_effort" text,
	"window_start_hour" integer DEFAULT 0 NOT NULL,
	"window_end_hour" integer DEFAULT 0 NOT NULL,
	"daily_cap" integer,
	"paused_claude_until" timestamp,
	"paused_codex_until" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "unit_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "model" text;