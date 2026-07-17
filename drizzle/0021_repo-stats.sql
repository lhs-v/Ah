CREATE TABLE "repo_stats" (
	"repo_key" text PRIMARY KEY NOT NULL,
	"stars" integer NOT NULL,
	"fetched_at" timestamp NOT NULL,
	"prev_stars" integer,
	"prev_fetched_at" timestamp,
	"stars_per_hour" double precision,
	"pushed_at" timestamp
);
