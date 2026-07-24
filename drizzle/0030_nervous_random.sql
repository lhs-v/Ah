ALTER TABLE "tasks" ALTER COLUMN "cwc_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "paper_notes" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "origin" text DEFAULT 'cwc' NOT NULL;