ALTER TABLE "papers" ADD COLUMN "organizations" jsonb;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "leaderboard_ranks" jsonb;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "cwc_predecessors" jsonb;--> statement-breakpoint
ALTER TABLE "papers" ADD COLUMN "cwc_successors" jsonb;