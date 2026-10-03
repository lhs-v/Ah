CREATE TABLE "paper_rank_history" (
	"paper_id" uuid NOT NULL,
	"observed_at" timestamp NOT NULL,
	"best_rank" integer,
	"benchmark_dataset" text,
	"bench_evals" jsonb,
	CONSTRAINT "paper_rank_history_paper_id_observed_at_pk" PRIMARY KEY("paper_id","observed_at")
);
--> statement-breakpoint
CREATE TABLE "repo_star_history" (
	"repo_key" text NOT NULL,
	"observed_at" timestamp NOT NULL,
	"stars" integer NOT NULL,
	CONSTRAINT "repo_star_history_repo_key_observed_at_pk" PRIMARY KEY("repo_key","observed_at")
);
--> statement-breakpoint
ALTER TABLE "paper_rank_history" ADD CONSTRAINT "paper_rank_history_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;