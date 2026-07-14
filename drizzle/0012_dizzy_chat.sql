CREATE TABLE "areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cwc_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	CONSTRAINT "areas_cwc_id_unique" UNIQUE("cwc_id")
);
--> statement-breakpoint
CREATE TABLE "methods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cwc_id" text,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"full_name" text,
	"description" text,
	"area_cwc_id" text,
	"introduced_year" integer,
	"source_paper_arxiv_id" text,
	"code_snippet_url" text,
	"image_url" text,
	"origin" text DEFAULT 'cwc' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	CONSTRAINT "methods_cwc_id_unique" UNIQUE("cwc_id"),
	CONSTRAINT "methods_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "paper_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"kind" text,
	"hf_id" text,
	"url" text,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "paper_methods" (
	"paper_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"source" text DEFAULT 'cwc' NOT NULL,
	CONSTRAINT "paper_methods_paper_id_method_id_pk" PRIMARY KEY("paper_id","method_id")
);
--> statement-breakpoint
CREATE TABLE "paper_repos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"url" text NOT NULL,
	"owner" text,
	"name" text,
	"stars" integer,
	"is_official" boolean DEFAULT false NOT NULL,
	"trending_score" double precision
);
--> statement-breakpoint
CREATE TABLE "paper_tasks" (
	"paper_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "paper_tasks_paper_id_task_id_pk" PRIMARY KEY("paper_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cwc_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"area_cwc_id" text,
	"parent_cwc_id" text,
	"level" integer DEFAULT 0 NOT NULL,
	"cwc_paper_count" integer,
	CONSTRAINT "tasks_cwc_id_unique" UNIQUE("cwc_id"),
	CONSTRAINT "tasks_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "cwc_id" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "thumbnail_url" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "trending_score" double precision;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "best_rank" integer;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "best_metric" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "benchmark_dataset" text;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "cwc_fetched_at" timestamp;--> statement-breakpoint
ALTER TABLE "paper_artifacts" ADD CONSTRAINT "paper_artifacts_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_methods" ADD CONSTRAINT "paper_methods_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_methods" ADD CONSTRAINT "paper_methods_method_id_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_repos" ADD CONSTRAINT "paper_repos_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_tasks" ADD CONSTRAINT "paper_tasks_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_tasks" ADD CONSTRAINT "paper_tasks_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;