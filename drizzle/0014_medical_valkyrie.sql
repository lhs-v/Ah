CREATE TABLE "classify_inbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "my_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"hue" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	CONSTRAINT "my_areas_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "task_area_map" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"my_area_id" uuid NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_area_map" ADD CONSTRAINT "task_area_map_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_area_map" ADD CONSTRAINT "task_area_map_my_area_id_my_areas_id_fk" FOREIGN KEY ("my_area_id") REFERENCES "public"."my_areas"("id") ON DELETE no action ON UPDATE no action;