CREATE TABLE "job_unit_failures" (
	"job" text NOT NULL,
	"unit_id" text NOT NULL,
	"failures" integer NOT NULL,
	"last_failed_at" timestamp NOT NULL,
	"last_error" text,
	CONSTRAINT "job_unit_failures_job_unit_id_pk" PRIMARY KEY("job","unit_id")
);
