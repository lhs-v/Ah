CREATE TABLE "curate_pair_verdicts" (
	"a_id" uuid NOT NULL,
	"b_id" uuid NOT NULL,
	"text_hash_a" text NOT NULL,
	"text_hash_b" text NOT NULL,
	"verdict" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "curate_pair_verdicts_a_id_b_id_pk" PRIMARY KEY("a_id","b_id")
);
--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "curated_at" timestamp;--> statement-breakpoint
ALTER TABLE "curate_pair_verdicts" ADD CONSTRAINT "curate_pair_verdicts_a_id_methods_id_fk" FOREIGN KEY ("a_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curate_pair_verdicts" ADD CONSTRAINT "curate_pair_verdicts_b_id_methods_id_fk" FOREIGN KEY ("b_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;