CREATE TABLE "benchmarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"origin" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"hf_id" text,
	"links" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "benchmarks_slug_unique" UNIQUE("slug"),
	CONSTRAINT "benchmarks_hf_id_unique" UNIQUE("hf_id")
);
--> statement-breakpoint
CREATE TABLE "paper_benchmarks" (
	"paper_id" uuid NOT NULL,
	"benchmark_id" uuid NOT NULL,
	"source" text NOT NULL,
	"quotes" jsonb,
	CONSTRAINT "paper_benchmarks_paper_id_benchmark_id_pk" PRIMARY KEY("paper_id","benchmark_id")
);
--> statement-breakpoint
ALTER TABLE "paper_benchmarks" ADD CONSTRAINT "paper_benchmarks_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_benchmarks" ADD CONSTRAINT "paper_benchmarks_benchmark_id_benchmarks_id_fk" FOREIGN KEY ("benchmark_id") REFERENCES "public"."benchmarks"("id") ON DELETE cascade ON UPDATE no action;