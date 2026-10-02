CREATE TABLE "daemon_heartbeat" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"started_at" timestamp NOT NULL,
	"tick_at" timestamp NOT NULL
);
