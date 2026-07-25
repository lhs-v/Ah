CREATE TABLE "note_run_policy" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"limit_per_run" integer DEFAULT 10 NOT NULL,
	"window_start_hour" integer DEFAULT 0 NOT NULL,
	"window_end_hour" integer DEFAULT 8 NOT NULL,
	"model" text,
	"run_now_requested" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
