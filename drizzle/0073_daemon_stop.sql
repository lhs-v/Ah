ALTER TABLE "daemon_heartbeat" ADD COLUMN "stopped_at" timestamp;--> statement-breakpoint
ALTER TABLE "daemon_heartbeat" ADD COLUMN "stop_reason" text;