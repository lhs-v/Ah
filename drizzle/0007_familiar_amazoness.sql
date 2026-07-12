CREATE TABLE "edge_insights" (
	"citing_id" uuid NOT NULL,
	"cited_id" uuid NOT NULL,
	"insight" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "edge_insights_citing_id_cited_id_pk" PRIMARY KEY("citing_id","cited_id")
);
--> statement-breakpoint
ALTER TABLE "edge_insights" ADD CONSTRAINT "edge_insights_citing_id_papers_id_fk" FOREIGN KEY ("citing_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_insights" ADD CONSTRAINT "edge_insights_cited_id_papers_id_fk" FOREIGN KEY ("cited_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;