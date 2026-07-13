CREATE TABLE "citation_mentions" (
	"citing_id" uuid NOT NULL,
	"cited_id" uuid NOT NULL,
	"ord" integer NOT NULL,
	"sentence" text NOT NULL,
	"section" text NOT NULL,
	CONSTRAINT "citation_mentions_citing_id_cited_id_ord_pk" PRIMARY KEY("citing_id","cited_id","ord")
);
--> statement-breakpoint
CREATE TABLE "citations" (
	"citing_id" uuid NOT NULL,
	"cited_id" uuid NOT NULL,
	"tier" text DEFAULT 'nominal' NOT NULL,
	"signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"origin" text NOT NULL,
	"status" text NOT NULL,
	"grade" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"decided_at" timestamp,
	CONSTRAINT "citations_citing_id_cited_id_pk" PRIMARY KEY("citing_id","cited_id")
);
--> statement-breakpoint
ALTER TABLE "paper_reception" ADD COLUMN "is_influential" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "intents" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "paper_references" ADD COLUMN "is_influential" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "citation_mentions" ADD CONSTRAINT "citation_mentions_citing_id_papers_id_fk" FOREIGN KEY ("citing_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citation_mentions" ADD CONSTRAINT "citation_mentions_cited_id_papers_id_fk" FOREIGN KEY ("cited_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_citing_id_papers_id_fk" FOREIGN KEY ("citing_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_cited_id_papers_id_fk" FOREIGN KEY ("cited_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;