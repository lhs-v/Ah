CREATE TABLE "edges" (
	"src_id" uuid NOT NULL,
	"dst_id" uuid NOT NULL,
	"type" text NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "edges_src_id_dst_id_type_pk" PRIMARY KEY("src_id","dst_id","type"),
	CONSTRAINT "edges_ordered" CHECK ("edges"."src_id" <= "edges"."dst_id")
);
--> statement-breakpoint
CREATE TABLE "embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"model" text NOT NULL,
	"vector" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "embeddings_paper_id_unique" UNIQUE("paper_id")
);
--> statement-breakpoint
ALTER TABLE "paper_reception" ADD COLUMN "citing_s2_id" text;--> statement-breakpoint
ALTER TABLE "paper_reception" ADD COLUMN "citing_arxiv_id" text;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_src_id_papers_id_fk" FOREIGN KEY ("src_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_dst_id_papers_id_fk" FOREIGN KEY ("dst_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;
